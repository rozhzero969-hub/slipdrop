# SlipDrop

Take a photo of a receipt on your iPhone. It lands in a folder on your PC, cropped to just the receipt and named after its invoice number.

1. Type the invoice number: `#0088`
2. Point the camera at the receipt. SlipDrop finds the paper, takes the photo when you hold still, cuts the table away and straightens it.
3. Tap **Send to PC**. `0088.jpg` is in your folder a few seconds later.

There are two apps with two logins. The phone login sends, the PC login receives.

## Set up the iPhone

1. Open **https://rozhzero969-hub.github.io/slipdrop/** in Safari.
2. Tap Share, then **Add to Home Screen**.
3. Open SlipDrop from the Home Screen, sign in with the phone login and allow the camera.

Needs iOS 16.4 or newer.

## Set up the PC

1. Download **SlipDrop-Setup.exe** from [Releases](../../releases/latest) and open it. It works on Intel, AMD and ARM PCs.
2. Windows may say it doesn't know the app, because it isn't signed with a paid certificate. Choose **More info**, then **Run anyway**.
3. Sign in with the PC login and choose the folder for your receipts.

SlipDrop keeps running next to the clock, so receipts arrive even when its window is closed.

## Good to know

| | |
|---|---|
| Two photos for one invoice | The second becomes `0088 (2).jpg`, or replaces the first if you pick that |
| Wrong number | Change it on the phone or the PC. The file is renamed too |
| No signal | The photo waits on the phone and goes out by itself later |
| A file with that name already exists | It is left alone. The receipt is saved as `0088 copy.jpg` |
| Upload a receipt somewhere | Drag it out of SlipDrop straight into the upload box |
| PC keys | Enter marks a receipt as entered, the arrows move, Ctrl+C copies the picture, Ctrl+F searches |

The free Supabase plan holds 1 GB of photos, which is a few thousand receipts. Settings shows how much is used.

## Run your own

You need a [Supabase](https://supabase.com) project and [Node](https://nodejs.org) 22 or newer.

1. Run [`supabase/migrations/20270101000000_slipdrop.sql`](supabase/migrations/20270101000000_slipdrop.sql) in the project's SQL editor.
2. Make the two logins there as well. Use your own passwords:

   ```sql
   select private.create_login('My shop', 'phone', 'a-good-password', 'sender', 'Phone');
   select private.create_login('My shop', 'pc', 'another-good-password', 'receiver', 'Work PC');
   ```

3. Put the project's address and publishable key in `.env`:

   ```
   VITE_SUPABASE_URL=https://your-project.supabase.co
   VITE_SUPABASE_KEY=sb_publishable_...
   ```

   That key is meant to be public. What a login can see is decided by the rules in the migration. Never put the secret key here.

4. Push to `main`. GitHub Actions publishes the phone app to GitHub Pages and the installer to Releases. Under Settings, Pages, set the source to **GitHub Actions** once.

To release a new PC version, raise `version` in `package.json` and push. Installed apps update themselves.

```
npm install
npm run dev        phone app in the browser
npm run desktop    PC app
npm test
```

## How it finds the receipt

Everything runs on the phone. Photos are only uploaded after the crop.

- A small neural network (1.3 MB) marks paper, edges and corners in each camera frame. It was trained for SlipDrop on generated scenes: receipts that are creased, curled, held in a hand or lying on busy tables.
- Its runtime in [`scanner-engine`](scanner-engine) is written in Rust and compiled to 39 KB of WebAssembly. To rebuild it, run `cargo build --release` there and copy the result to `public/scanner/engine.wasm`.
- [`src/scan`](src/scan) traces the exact paper edge in the full photo, undoes the camera angle, flattens curled sides, fills torn corners and evens out shadows.

## Licence

MIT. The network started from LCNet weights by [timm](https://github.com/huggingface/pytorch-image-models) (Apache 2.0). The typeface is [Inter](https://rsms.me/inter/) (OFL).
