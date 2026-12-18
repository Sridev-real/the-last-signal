# THE LAST SIGNAL — C# ASP.NET Core Backend Reference (`backend-csharp/`)

This folder implements the co-op room relay, authoritative host sync, and SSE event streaming backend in **C# (.NET 8+ ASP.NET Core)**, matching every `/api/coop/*` endpoint consumed by the browser client (`src/networking/MultiplayerService.ts`).

## Environment Note
- The AI Studio browser preview container runs on Node.js (`server.ts` on port `3000`) because the `.NET SDK` (`dotnet`) is not installed inside this Linux sandbox.
- Outside this sandbox (or on Windows/Linux with .NET 8/9/10 SDK installed), you can run the C# backend directly:

```bash
cd backend-csharp
dotnet run
```

This starts `CoopRelayController` on `http://localhost:5000` with identical `/api/coop/rooms` REST + SSE semantics.
