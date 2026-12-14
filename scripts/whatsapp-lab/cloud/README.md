# Private simulator

Run `node cloud/build.mjs > /tmp/wa-demo.mjs` from scripts/whatsapp-lab.
Deploy the generated ES module to websites-demo-studio on demo.websites.co.zw/*.
Set STUDIO_KEY as a Worker secret using a random 16-character uppercase alphanumeric value. Rotate it to invalidate all sessions. Never commit the code.

Only use fictional data. Simulation state stays in browser local storage. Lock ends the browser session. Start over clears the simulation. The owner code illustrates linking within a single browser. This is not production authorization.

After rebuilding, test denied asset access, sign-in, sample business, linking, editing, approval, restore, revocation, reset and Lock.
