# OpenBeacon web viewer

The read-only web viewer for [OpenBeacon](https://openbeacon.net), a privacy-first family location sharing app. Someone links it by scanning a QR code with their phone, and it shows what that phone sees: the live map, Timeline, Places and History. It decrypts everything in the browser, so the server it talks to still can't read locations or pictures.

This image serves the viewer's files and nothing else. It sends a strict Content Security Policy that lets the page connect only to the server and storage you give it.

## Settings

| Variable                     | What it does                                                                                                                  |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `OPENBEACON_SERVER_URL`      | Required. The address phones use for your server, such as `https://beacon.example.com`.                                       |
| `OPENBEACON_STORAGE_ORIGINS` | Optional. Storage addresses for pictures and the map, separated by spaces, when they aren't on the same domain as the viewer. |

It listens on port 8080. The [self-hosted Docker Compose file](https://github.com/LSP-Software/OpenBeacon/blob/main/self-host/docker-compose.yml) runs it at `/viewer` on your server's domain and sets `OPENBEACON_SERVER_URL` from your domain, so there is nothing to fill in.

## Run your own server

A server is four images next to PostgreSQL, a Redis-compatible cache and S3-compatible storage:

| Image                                                                                                     | What it does                       |
| --------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| [`lspsoftware/openbeacon-backend`](https://hub.docker.com/r/lspsoftware/openbeacon-backend)               | The API the app talks to           |
| [`lspsoftware/openbeacon-scheduled-jobs`](https://hub.docker.com/r/lspsoftware/openbeacon-scheduled-jobs) | Clean-up jobs and account deletion |
| [`lspsoftware/openbeacon-map-tiles`](https://hub.docker.com/r/lspsoftware/openbeacon-map-tiles)           | Keeps the map up to date           |
| [`lspsoftware/openbeacon-viewer`](https://hub.docker.com/r/lspsoftware/openbeacon-viewer)                 | The read-only web viewer           |

Start with [Quick start with Docker](https://docs.openbeacon.net/docs/self-host/quick-start-with-docker). Every setting is in the [environment variables reference](https://docs.openbeacon.net/docs/self-host/configuration/environment-variables).

## Tags

`latest-stable` is the newest release. Each release is also tagged with its server version, such as `0.41.0`.

## Links

- [Website](https://openbeacon.net)
- [Source code on GitHub](https://github.com/LSP-Software/OpenBeacon)
- [Docs](https://docs.openbeacon.net)
- [Licence: AGPL-3.0 with the Commons Clause](https://github.com/LSP-Software/OpenBeacon/blob/main/LICENSE.md)
