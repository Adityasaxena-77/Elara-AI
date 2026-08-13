# Elara AI — Setup Guide (VS Code)

A working English-speaking practice app: real login/signup, microphone input,
automatic female voice replies, and a live English Coach sidebar.

## Folder structure
```
elara-ai/
  server.js          <- backend (auth + AI proxy)
  package.json
  .env.example        <- copy this to .env and fill in your key
  data/
    users.json         <- accounts get saved here automatically
  public/
    login.html
    signup.html
    Elara.html          <- the main app (protected, requires login)
    style.css
```

## 1. Open the folder in VS Code
File → Open Folder → select this `elara-ai` folder.

## 2. Get an Anthropic API key
Go to https://console.anthropic.com/settings/keys and create a key
(starts with `sk-ant-...`). New accounts get some free trial credit.

## 3. Create your .env file
In VS Code's file explorer, duplicate `.env.example`, rename the copy to
exactly `.env` (no `.example`, no `.txt`), and fill it in:
```
ANTHROPIC_API_KEY=sk-ant-api03-xxxxxxxxxxxxxxxxxxxxxxxxxxxx
AUTH_SECRET=any_long_random_string_you_like
PORT=3000
```
⚠️ Windows sometimes hides file extensions — turn on "File name extensions"
in File Explorer's View tab to make sure the file is really named `.env`.

## 4. Install dependencies
Open a terminal in VS Code (Terminal → New Terminal) and run:
```
npm install
```

## 5. Start the server
```
npm start
```
You should see:
```
Elara AI server running!
Open in Chrome:  http://localhost:3000/login.html
Self-check:      http://localhost:3000/api/health
```
Leave this terminal running — closing it stops the server.

## 6. Open it in the browser
Go to **http://localhost:3000/login.html** (not a `file://` path — micro-
phone access only works on `http://localhost` or `https://`).

Click "Create one" to sign up with a name, email, and password. You'll land
on the main chat page, already logged in.

## Troubleshooting

**"Unable to connect to Elara" or any chat error**
Open http://localhost:3000/api/health in the browser. It tells you exactly
what's wrong:
- `hasApiKey: false` → your `.env` isn't being read. Check the filename and
  that it sits next to `server.js`, then restart `npm start`.
- `apiKeyLooksValid: false` → the key doesn't start with `sk-ant-` — you
  may have pasted it wrong.
- `hasFetch: false` → your Node.js is older than 18. Update at nodejs.org.
Also check the VS Code terminal — real errors (invalid key, rate limits,
etc.) are printed there, and now also shown directly in the chat itself
instead of a generic message.

**Microphone button does nothing / no permission popup**
Make sure the address bar says `http://localhost:3000/...`, not a file
path. Click the padlock/info icon next to the address bar → Microphone →
Allow, then reload.

**Port 3000 already in use**
Change `PORT=3000` to `PORT=3001` (or any free port) in `.env`, then open
`http://localhost:3001/login.html` instead.

**Signup says "account already exists" and you want to start fresh**
Stop the server and clear out `data/users.json` back to `[]`.

## Notes on this build
- Accounts are stored in a local JSON file (`data/users.json`), with
  passwords hashed using bcrypt — good for personal/local use. For a public
  multi-user deployment you'd swap this for a real database (Postgres,
  etc.).
- Pronunciation scoring is intentionally left out — it needs a phoneme-level
  speech API this demo doesn't have, and the app is built to never fake a
  correction it can't actually verify.
