# Picsel

Tekstipohjainen tutustumissovellus (PWA): yhteinen aula 1000×1000-pikselilaudalla, molemminpuolinen hyväksyntä kontakteille ja puhelinkopeille, ryhmät koppien sisällä, Gemini-concierge ja Ilmoitustaulu. Spesifikaatio ja muutoshistoria: [`memory/PRD.md`](memory/PRD.md).

- `backend/` – FastAPI + MongoDB (`server.py`), testit `backend/tests/`
- `frontend/` – React (Create React App + craco), Tailwind, shadcn/ui

## Vaatimukset

- Python 3.11+
- Node.js 20+ ja Yarn 1 (`corepack enable` tai `npm i -g yarn`)
- MongoDB 6+ (esim. `docker run -d -p 27017:27017 mongo:8`)
- Gemini API -avain conciergea varten: <https://aistudio.google.com/apikey> (ilman avainta muu sovellus toimii, concierge vastaa "Concierge ei vastaa juuri nyt")

## Backend

```bash
cd backend
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env        # täytä GEMINI_API_KEY (ilmainen) tai ANTHROPIC_API_KEY
uvicorn server:app --reload --host 127.0.0.1 --port 8001
```

## Frontend

```bash
cd frontend
yarn install
cp .env.example .env        # REACT_APP_BACKEND_URL jää tyhjäksi paikallisesti
yarn start                  # http://localhost:3000
```

Kehityspalvelin välittää `/api`-kutsut backendille (`src/setupProxy.js`, oletus `http://127.0.0.1:8001`). Tämä on tarpeen, koska istuntoeväste `picsel_session` on `Secure`, `Path=/api` ja hyväksytään vain saman alkuperän pyynnöissä.

Tuotannossa frontendin build ja `/api` tarjoillaan samasta osoitteesta (käänteinen välityspalvelin). Jos backend on eri osoitteessa, aseta `REACT_APP_BACKEND_URL` ennen `yarn build`ia.

## Testit

Backend-testit ovat HTTP-testejä, jotka ajetaan käynnissä olevaa sovellusta vastaan:

```bash
cd backend
export REACT_APP_BACKEND_URL=http://localhost:3000   # frontend + /api samasta osoitteesta
export MONGO_URL=mongodb://127.0.0.1:27017 DB_NAME=picsel_dev
pytest
```

Kun `MONGO_URL` ja `DB_NAME` on asetettu, `tests/conftest.py` nollaa liittymisten nopeusrajoituksen (30/h/IP) ennen jokaista testiä. `test_pwa_files` vaatii, että frontend vastaa samassa osoitteessa.

## Deploy on one server (VPS)

Needs a Linux VPS with Docker (e.g. Ubuntu + Docker) and ports 80 and 443 open.

```bash
git clone https://github.com/suomunalle-creator/mobile-app-preview.git picsel && cd picsel
cp deploy/.env.example .env   # set PICSEL_DOMAIN (own domain, or <ip-with-dashes>.sslip.io) and ANTHROPIC_API_KEY
docker compose up -d --build
```

Caddy serves the app and gets the HTTPS certificate; `/api` (including the `/api/ws` websocket)
goes to the backend, which runs one worker because the realtime hub is in-process. MongoDB data is
kept in the `mongo_data` volume. Update: `git pull && docker compose up -d --build`.

## Deploy on Hostinger web hosting (Node.js, no VPS)

Shared web hosting cannot run Python, MongoDB or incoming WebSockets, so `server-node/` is a
Node.js (Express) port of `backend/server.py` with the same `/api`. It also serves the built
React app. Differences: no `/api/ws` (the app polls; it is built with `REACT_APP_REALTIME=off`),
the red-light sweep runs from requests instead of a timer, and the locked extra floors are left out.

1. MongoDB Atlas: create a free cluster, a database user, and under Network Access allow
   `0.0.0.0/0` (Hostinger's outgoing IPs are not fixed). Copy the connection string.
2. hPanel → Websites → Add website → Node.js app → import this GitHub repository (branch `main`).
   - Framework: Express (or Other), Node.js 22
   - Build command: `npm run build`
   - Entry file: `server-node/index.js`
3. Environment variables: `MONGO_URL` (the Atlas string, or use hPanel's MongoDB Atlas connect
   wizard), `DB_NAME=picsel`, optionally `GEMINI_API_KEY` (free Gemini concierge) or `ANTHROPIC_API_KEY` (Claude). Deploy.
4. One pixel per phone number (optional until set): create a Twilio account and a Verify service,
   then add `SMS_PROVIDER=twilio`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_VERIFY_SID` and a
   long random `PHONE_SECRET` (keys the stored number hashes; never change it once players have joined).
   `PHONE_COUNTRIES` (default `358`) lists allowed calling codes. Without these, joining needs no phone.
5. Face-to-face activation is on by default: a new pixel waits until a player who is in scans its
   QR code (3 per player per 28 days; unactivated pixels go after 7 days). `ACTIVATION=off` turns it off.

Run the API tests against it locally: start `npm start` with `PORT=8002 MONGO_URL=... DB_NAME=...`
and run `pytest` in `backend/` with `REACT_APP_BACKEND_URL=http://localhost:8002`
(deselect `tests/test_realtime_ws.py`: there is no WebSocket on this backend).
The phone tests (`tests/test_phone.py`) need a second server with `SMS_PROVIDER=test SMS_TEST_CODE=424242`
and the same `SMS_TEST_CODE` in the pytest environment; nothing is sent in test mode.
Run the main suite against a server with `ACTIVATION=off`; `tests/test_activation.py` needs one with
activation on (and MONGO_URL + DB_NAME in the pytest environment).

## Lisenssi ja osallistuminen

GNU AGPL v3 tai uudempi, katso [LICENSE](LICENSE). Ohjeet osallistujille: [CONTRIBUTING.md](CONTRIBUTING.md).
