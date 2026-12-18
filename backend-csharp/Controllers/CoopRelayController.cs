using System.Collections.Concurrent;
using System.Text.Json;
using System.Threading.Channels;
using Microsoft.AspNetCore.Mvc;
using TheLastSignal.Backend.Models;

namespace TheLastSignal.Backend.Controllers;

[ApiController]
[Route("api/coop")]
public sealed class CoopRelayController : ControllerBase
{
    private static readonly ConcurrentDictionary<string, CoopRoomState> Rooms = new();
    private static readonly ConcurrentDictionary<string, ConcurrentDictionary<Guid, Channel<string>>> Subscribers = new();
    private static readonly JsonSerializerOptions JsonOpts = new(JsonSerializerDefaults.Web);

    [HttpGet("/api/health")]
    public IActionResult Health() => Ok(new { ok = true, runtime = "ASP.NET Core C#", rooms = Rooms.Count });

    [HttpPost("rooms")]
    public IActionResult CreateRoom([FromBody] CreateRoomRequest req)
    {
        var uid = (req.Uid ?? string.Empty).Trim();
        if (string.IsNullOrEmpty(uid))
            return BadRequest(new { error = "Missing player UID." });

        var hostRole = req.Role == "mote" ? "mote" : "arin";
        var guestRole = hostRole == "arin" ? "mote" : "arin";
        var chapterId = Math.Clamp(req.ChapterId ?? 1, 1, 7);
        var roomId = GenerateRoomCode();

        var room = new CoopRoomState
        {
            RoomId = roomId,
            HostUid = uid,
            HostName = string.IsNullOrWhiteSpace(req.Name) ? "Operative" : req.Name.Trim()[..Math.Min(48, req.Name.Trim().Length)],
            HostRole = hostRole,
            GuestRole = guestRole,
            ChapterId = chapterId,
            CheckpointId = $"ch{chapterId}_cp1",
        };

        Rooms[roomId] = room;
        Subscribers[roomId] = new ConcurrentDictionary<Guid, Channel<string>>();
        return Ok(new { roomId });
    }

    [HttpPost("rooms/{roomId}/join")]
    public IActionResult JoinRoom(string roomId, [FromBody] JoinRoomRequest req)
    {
        var code = NormalizeCode(roomId);
        if (!Rooms.TryGetValue(code, out var room))
            return NotFound(new { error = "Room code not found." });

        if (string.IsNullOrWhiteSpace(req.Uid))
            return BadRequest(new { error = "Missing player UID." });

        lock (room)
        {
            if (room.HostUid != req.Uid && !string.IsNullOrEmpty(room.GuestUid) && room.GuestUid != req.Uid)
                return Conflict(new { error = "Room already has two players." });

            if (room.HostUid != req.Uid)
            {
                room.GuestUid = req.Uid.Trim();
                room.GuestName = string.IsNullOrWhiteSpace(req.Name) ? "Partner" : req.Name.Trim();
            }
        }

        Broadcast(room);
        return Ok(new { ok = true, roomId = room.RoomId });
    }

    [HttpPost("rooms/{roomId}/swap")]
    public IActionResult SwapRoles(string roomId, [FromBody] HostActionRequest req)
    {
        if (!Rooms.TryGetValue(NormalizeCode(roomId), out var room))
            return NotFound(new { error = "Room not found." });

        lock (room)
        {
            if (req.Uid != room.HostUid)
                return StatusCode(403, new { error = "Only host can swap roles." });
            (room.HostRole, room.GuestRole) = (room.GuestRole, room.HostRole);
        }

        Broadcast(room);
        return Ok(new { ok = true });
    }

    [HttpPost("rooms/{roomId}/start")]
    public IActionResult StartMission(string roomId, [FromBody] HostActionRequest req)
    {
        if (!Rooms.TryGetValue(NormalizeCode(roomId), out var room))
            return NotFound(new { error = "Room not found." });

        lock (room)
        {
            if (req.Uid != room.HostUid)
                return StatusCode(403, new { error = "Only host can launch co-op." });
            room.Status = "playing";
            if (req.ChapterId.HasValue)
                room.ChapterId = Math.Clamp(req.ChapterId.Value, 1, 7);
        }

        Broadcast(room);
        return Ok(new { ok = true });
    }

    [HttpPost("rooms/{roomId}/sync")]
    public IActionResult SyncState(string roomId, [FromBody] SyncRoomRequest req)
    {
        if (!Rooms.TryGetValue(NormalizeCode(roomId), out var room))
            return NotFound(new { error = "Room not found." });

        lock (room)
        {
            if (req.Uid != room.HostUid && req.Uid != room.GuestUid)
                return StatusCode(403, new { error = "Not a room member." });

            if (req.Player is { Role: "arin" or "mote" } p)
            {
                room.Players[p.Role] = p with
                {
                    Uid = req.Uid,
                    Battery = Math.Clamp(p.Battery, 0, 100),
                    Health = Math.Clamp(p.Health, 0, 100),
                    UpdatedAtMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
                };
            }

            if (req.AddFlags is not null)
            {
                foreach (var flag in req.AddFlags)
                {
                    if (!string.IsNullOrWhiteSpace(flag) && !room.CompletedFlags.Contains(flag) && room.CompletedFlags.Count < 40)
                        room.CompletedFlags.Add(flag);
                }
            }

            if (req.AddRecordings is not null)
            {
                foreach (var rec in req.AddRecordings)
                {
                    if (!string.IsNullOrWhiteSpace(rec) && !room.RecordingsFound.Contains(rec) && room.RecordingsFound.Count < 20)
                        room.RecordingsFound.Add(rec);
                }
            }

            if (req.Uid == room.HostUid)
            {
                if (req.ChapterId.HasValue) room.ChapterId = Math.Clamp(req.ChapterId.Value, 1, 7);
                if (!string.IsNullOrWhiteSpace(req.CheckpointId)) room.CheckpointId = req.CheckpointId;
                if (req.KeysCollected is not null) room.KeysCollected = req.KeysCollected.Take(10).ToList();
                if (req.PodsRescued.HasValue) room.PodsRescued = Math.Clamp(req.PodsRescued.Value, 0, 20);
                if (req.Enemies is not null) room.Enemies = req.Enemies.Take(12).ToList();
                if (req.Status == "ended") room.Status = "ended";
            }

            room.LastTouch = DateTimeOffset.UtcNow;
        }

        Broadcast(room);
        return Ok(new { ok = true });
    }

    [HttpGet("rooms/{roomId}/events")]
    public async Task StreamEvents(string roomId, CancellationToken ct)
    {
        var code = NormalizeCode(roomId);
        if (!Rooms.TryGetValue(code, out var room) || !Subscribers.TryGetValue(code, out var subs))
        {
            Response.StatusCode = 404;
            return;
        }

        Response.Headers.ContentType = "text/event-stream";
        Response.Headers.CacheControl = "no-cache";
        Response.Headers.Connection = "keep-alive";

        var subId = Guid.NewGuid();
        var channel = Channel.CreateUnbounded<string>();
        subs[subId] = channel;

        try
        {
            string initialJson;
            lock (room) initialJson = JsonSerializer.Serialize(room, JsonOpts);
            await Response.WriteAsync($"data: {initialJson}\n\n", ct);
            await Response.Body.FlushAsync(ct);

            await foreach (var msg in channel.Reader.ReadAllAsync(ct))
            {
                await Response.WriteAsync($"data: {msg}\n\n", ct);
                await Response.Body.FlushAsync(ct);
            }
        }
        finally
        {
            subs.TryRemove(subId, out _);
        }
    }

    private static void Broadcast(CoopRoomState room)
    {
        if (!Subscribers.TryGetValue(room.RoomId, out var subs)) return;
        string json;
        lock (room) json = JsonSerializer.Serialize(room, JsonOpts);
        foreach (var ch in subs.Values)
            ch.Writer.TryWrite(json);
    }

    private static string NormalizeCode(string raw) =>
        new string((raw ?? string.Empty).ToUpperInvariant().Where(char.IsLetterOrDigit).ToArray());

    private static string GenerateRoomCode()
    {
        const string alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
        var chars = new char[6];
        for (int i = 0; i < 6; i++)
            chars[i] = alphabet[Random.Shared.Next(alphabet.Length)];
        return new string(chars);
    }
}
