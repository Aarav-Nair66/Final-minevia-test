# Minevia - 1.8.9 Tier Testing

Live Node.js app (Express + Socket.IO): real-time queues, test chats, results, leaderboard, support tickets and a moderation panel.

## Owner login (change the password after first login)
- Username (IGN): `MineviaOwner`
- Password: `Minevia@Owner2026!`

Set `OWNER_USERNAME` / `OWNER_PASSWORD` environment variables to override. If `OWNER_PASSWORD` is set it is re-applied on every boot.

## Run locally
    npm install
    npm start        # http://localhost:3000

## Environment variables
- OWNER_USERNAME / OWNER_PASSWORD: root owner account
- DATA_DIR: folder for the database and uploaded images (point it at a Render Disk, e.g. /var/data)
- STRICT_FP=0: disable browser-fingerprint matching in anti-alt (cookie + storage matching stays on)

## Custom mode pictures
Put fireball.png, bedfight.png, siderush.png, crossmap.png, blockfight.png in public/img/modes/ and they replace the emoji icons automatically.
