using System.Text.Json.Serialization;

namespace TheLastSignal.Backend.Models;

public sealed record PlayerSyncDto
{
    public string Uid { get; init; } = string.Empty;
    public string Role { get; init; } = "arin";
    public double X { get; init; }
    public double Y { get; init; }
    public double Z { get; init; }
    public double Yaw { get; init; }
    public string Anim { get; init; } = "idle";
    public bool Crouching { get; init; }
    public bool LampActive { get; init; }
    public int Battery { get; init; } = 100;
    public int Health { get; init; } = 100;
    public bool Online { get; init; } = true;
    public long UpdatedAtMs { get; init; }
}

public sealed record EnemySyncDto
{
    public string Id { get; init; } = string.Empty;
    public double X { get; init; }
    public double Y { get; init; }
    public double Z { get; init; }
    public double Yaw { get; init; }
    public string State { get; init; } = "patrol";
    public double Awareness { get; init; }
}

public sealed class CoopRoomState
{
    public required string RoomId { get; init; }
    public required string HostUid { get; init; }
    public required string HostName { get; set; }
    public required string HostRole { get; set; }
    public string GuestUid { get; set; } = string.Empty;
    public string GuestName { get; set; } = string.Empty;
    public required string GuestRole { get; set; }
    public string Status { get; set; } = "lobby";
    public int ChapterId { get; set; } = 1;
    public string CheckpointId { get; set; } = "ch1_cp1";
    public List<string> CompletedFlags { get; } = new();
    public List<string> KeysCollected { get; set; } = new();
    public List<string> RecordingsFound { get; } = new();
    public int PodsRescued { get; set; }
    public Dictionary<string, PlayerSyncDto?> Players { get; } = new()
    {
        ["arin"] = null,
        ["mote"] = null,
    };
    public List<EnemySyncDto> Enemies { get; set; } = new();

    [JsonIgnore]
    public DateTimeOffset LastTouch { get; set; } = DateTimeOffset.UtcNow;
}

public sealed record CreateRoomRequest(string Uid, string? Name, string? Role, int? ChapterId);
public sealed record JoinRoomRequest(string Uid, string? Name);
public sealed record HostActionRequest(string Uid, int? ChapterId);
public sealed record SyncRoomRequest(
    string Uid,
    PlayerSyncDto? Player,
    List<string>? AddFlags,
    List<string>? AddRecordings,
    int? ChapterId,
    string? CheckpointId,
    List<string>? KeysCollected,
    int? PodsRescued,
    List<EnemySyncDto>? Enemies,
    string? Status
);
