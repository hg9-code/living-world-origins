# Local setup for Windows, Linux and macOS

Install Git and Node.js 22.12+ on the 22 line or Node 24 LTS with its bundled npm. CI uses Node 22. Linux validation used Node 24.22.3 and npm 11.19.1. Use a normal writable folder, PowerShell on Windows or a terminal on Linux and macOS.

```sh
git clone https://github.com/hg9-code/living-world-origins.git
cd living-world-origins
git switch feature/phase-06-peers
node --version
npm --version
npm ci
npm run typecheck
npm run test
npm run dev
```

After merge use main and omit the branch switch. The committed package-lock.json determines dependencies. On Windows, use npm.cmd if local PowerShell policy blocks npm.ps1. Do not change execution policy. Stop running servers before reinstalling.

Open the printed localhost URL, normally http://localhost:5173/. Explore the glade or append `?npc`, `?ecosystem` or `?peers`. Use a current browser with Web Crypto, module workers, WebRTC and IndexedDB. WebGL2 is needed for the 3D views. No Docker, account, signaling service or game backend is required. Initial installation needs registry access.

Use Ctrl+C to stop Vite. Restart after changing environment variables. A port conflict can change the URL and therefore the IndexedDB origin. See [production preview](LOCAL_PC_DEPLOYMENT.md), [two-browser testing](P2P_TEST_PLAN.md) and [LAN setup](LOCAL_NETWORK_TESTING.md).
