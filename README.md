# NammaSetu

**Your voice, on the record.** A location-aware, voice-first civic issue reporting prototype that works wherever a person can share their device location or enter an area manually.

## Run locally

Requires Node.js 18 or newer. No package installation is needed.

```bash
node server.js
```

Then open [http://127.0.0.1:4173](http://127.0.0.1:4173).

Docker is also supported for a local run, if Docker Compose is installed:

```bash
docker compose up --build
```

Compose keeps this prototype's JSON data in a named local volume and binds the app to this machine only. A public hackathon link still needs a hosted deployment and persistent storage. The local packaging may need to be adapted to the event's supplied Docker template.

If port 4173 is already in use, set `NAMMASETU_HOST_PORT` to another free port before starting Compose. For example, in PowerShell use `$env:NAMMASETU_HOST_PORT = "4174"`, then run `docker compose up --build` and open `http://127.0.0.1:4174`.

See [ROUND2_CHECKLIST.md](ROUND2_CHECKLIST.md) for the submission deliverables, product checks, current schedule discrepancy, and Round 3 preparation.

Open the app through the local server; direct-file mode cannot sign users in or save reports. The small HTTP API stores reports in `data/reports.json`. Submissions stay in the submitting account's list and on this machine; the prototype does not contact a municipal agency.

Each person can create a separate account with a unique email address. Passwords are stored as salted scrypt hashes in `data/users.json`; session cookies are HTTP-only and expire after 12 hours. Reports created by one account are only returned to that account. This local prototype does not verify email addresses or provide password recovery.

## Product flow

1. Pick an issue type and speaking language.
2. Record a short description with browser speech recognition, dictate with Wispr Flow, or type.
3. Tap **Use my location** to attach device GPS coordinates, or enter an area manually, and optionally add a landmark.
4. Review the structured report, save it privately, and get a case reference.
5. Share or copy a ready-to-send complaint. Search for an official local channel using the issue and entered area or GPS coordinates.
6. After filing it with a service, mark it as submitted. Mark it resolved when the issue is fixed; these are your own updates, not authority confirmations.

The location picker requests browser permission only after the person taps **Use my location**. GPS coordinates are saved only with a submitted report on this local server; the app does not send them to a geocoder. If a person chooses **Find an official channel**, the location and issue are sent as Google Search terms, including GPS coordinates if GPS was used. People can enter an area manually if they decline or their browser cannot provide GPS. The prototype does not resolve coordinates to city/ward boundaries or route reports to officials.

The language picker enables English (`en-IN`), Kannada (`kn-IN`), Hindi (`hi-IN`), Tamil (`ta-IN`), Bengali (`bn-IN`), and Telugu (`te-IN`). In supported desktop Chrome versions, the mic first checks for on-device speech recognition and can prepare the selected language pack on the first tap; audio is then processed on the device. If that language pack is unavailable, the app falls back to the browser's online speech service. Browser support, pack availability, and microphone permission vary. Typing and Wispr Flow dictation remain available as fallbacks.

## Build brief and scope

The signed-in Round 2 brief says there is no common problem statement. Pick one of five themes and a real problem; the main task should be completed by speaking, with one core flow working end to end. NammaSetu chooses public infrastructure and civic services: help a resident turn a spoken neighborhood issue into a reviewed complaint and a clear next step. The area is user-supplied or based on optional GPS, with no city or ward hardcoded.

The dashboard asks for public GitHub code that runs without secret keys, a public or unlisted YouTube demo of up to three minutes showing the product working, a PDF pitch deck covering the problem, users, dependencies, and launch plan, and an optional live link. The project folder contains no public GitHub repository yet; local user and report data must stay out of any public source upload.

## API

- `GET /api/health`
- `GET /api/auth/me`
- `POST /api/auth/register` with `name`, `email`, `password`
- `POST /api/auth/login` with `email`, `password`
- `POST /api/auth/logout`
- `GET /api/reports`
- `POST /api/reports` with `description`, `category`, `area`, `landmark`, `language`, and optional `latitude` / `longitude`
- `PATCH /api/reports/:id` to mark personal follow-up (`Submitted by me`, then `Resolved by me`)

The prototype can prepare and share a complaint, but a person must choose and submit it to a service themselves. Follow-up statuses are self-reported and do not claim an authority received or resolved a case. A production deployment would need a privacy-reviewed location service, verified local boundaries, HTTPS, rate limits, email verification, password recovery, and authorised civic service integrations.
