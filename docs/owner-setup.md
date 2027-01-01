# Owner setup guide

Four things only you can do, because they need your accounts. Each takes about 10 minutes and none costs money
(except the optional one at the end). You can do them in any order. Ask Claude if any step is unclear.

---

## 1. Get alerts on your phone (Telegram, free)

You will be messaged when a payment is held for review, when a phone goes quiet, and when a phone can't capture payments.

1. In Telegram, search for **@BotFather** and send `/newbot`. Follow the questions (pick any name).
   It replies with a **token** that looks like `123456789:ABCdef...`. Keep it private.
2. Open your new bot in Telegram and press **Start**. (A bot cannot message you until you do.)
3. Find your **chat ID**: message **@userinfobot**. It replies with `Id: 123456789`.
4. Give both to PayTrace **without pasting them into any chat**. Either:
   - In Supabase: Edge Functions, then **Secrets**, then add `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID`, or
   - Tell Claude "I have my Telegram values" and Claude opens a secure box where only you type them.
5. In the dashboard open **Settings** and press **Send a test message**. It should arrive in seconds.
   If it says Telegram refused it, the token or chat ID is wrong, or you didn't press Start in step 2.

## 2. Make the permanent app key (one time)

Without this, every new version of the app must be uninstalled first, and the phone has to be approved again.
With it, a new version installs over the old one like a normal update.

You need Java on your computer. On a Mac, in Terminal: `brew install --cask temurin@17`.

1. Download this project (or ask Claude for the file), open Terminal in its folder, and run:
   `./scripts/create-android-key.sh`
2. It creates the key in a folder called `paytrace-signing` in your home folder, then helps you copy 4 values into
   GitHub, one at a time. It tells you exactly what to click.
3. **Back up the `paytrace-signing` folder** (password manager or a USB stick). If it is lost, every phone must be
   reinstalled once. Never email it or upload it anywhere else.
4. Go to the repository's **Actions** tab, run **Build Android APK**, and install the result on your phones.
   Uninstall the old app first this one last time. After that, updates install normally.

The build page tells you whether a build used your permanent key or a temporary one.

**If it says GitHub is signed in as a different account:** that is fine. Only the owner account (`alexzanejk`) may
store secrets, so the script skips the automatic route and shows you GitHub's web page instead. Paste the four
values there while signed in as the owner. If the key was made but not loaded, run
`bash scripts/create-android-key.sh --upload-only`. To copy one value at a time without showing it:
`bash scripts/create-android-key.sh --copy ANDROID_KEYSTORE_BASE64` (then the other three names).

## 3. Turn on two-step login for the dashboard (free)

1. Install an authenticator app on your phone that **backs itself up**: Google Authenticator (signed in to your
   Google account), Microsoft Authenticator, Authy or 1Password. This matters: if you lose the phone and the app
   doesn't back up, you are locked out.
2. In the dashboard open **Settings**, press **Set up two-step login**, scan the picture, type the 6-digit code.
3. From now on signing in asks for your password and a code. A stolen password alone no longer works.

If you ever lose access: ask Claude, or in Supabase's SQL editor run
`delete from auth.mfa_factors where user_id = '<your user id>';` and sign in with just your password again.

## 4. Optional, costs money: leaked-password check

Supabase can refuse any password that has appeared in a known leak. **This is only available on the Pro plan
($25 per month)**, so it is your call. Two-step login (step 3) protects you much more, and it is free.
If you ever upgrade for another reason (Pro also stops the project pausing when idle), turn it on under
Authentication, then Providers, then Email.

---

## 5. Let your website check transaction IDs

Your website's admin and super-admin servers can ask PayTrace whether a customer's transaction ID really arrived, and
for how much. Everything is done on the dashboard, nothing is typed into Supabase:

1. Open the dashboard and go to **Websites** (formerly API access).
2. Type the name of the server (for example "Website admin") and press **Make key**. Do this once per server.
3. The key is shown **once**. Press **Copy key**, or **Copy instructions with this key**, and send it to your developer
   privately. If it is lost, revoke it and make a new one: PayTrace keeps only a scrambled version and cannot show it again.
4. Press **Copy instructions for the developer** (no key inside) to give them the endpoint and what to show for each
   answer. **Copy endpoint** copies just the address.
5. To stop a server (or if a key leaks), press **Revoke** next to its key. It stops working immediately. The list shows
   when each key was last used.

The developer's guide is also in `docs/verify-api.md`.

## If a payment message arrives while the phone is off

You don't need to do anything. Every 15 minutes (and when the app opens or the phone restarts) PayTrace looks
through the phone's own message inbox for payment messages it missed and sends them. It needs the **"Read SMS"**
permission: when the app first asks for SMS permissions, allow all of them. The phone's screen shows
"Inbox last checked ... Recovered N missed messages", and so does the Phones page. A phone that has been off for a
long time catches up with up to 7 days of messages.

## When the dashboard says a phone is Offline

Each phone tells the dashboard "I'm online" every 30 seconds. If three in a row are missed (about a minute and a half),
the phone shows **Offline** and a red strip appears on every page. If it stays offline for 3 minutes, you also get a
Telegram message (once set up). The dashboard cannot tell *why* a phone is offline: switched off, battery dead, no
internet, or the app was stopped all look the same.

- Check the phone is on, has internet, and PayTrace is open. Payments sent to it may be missing meanwhile.
- **A phone that goes offline when its screen turns off** (and comes back when you wake it) is being stopped by the
  phone brand's own battery manager. Allowing "no battery limit" is not enough on Vivo, OnePlus, Oppo, Realme, Xiaomi
  and Samsung. The app's setup page lists the extra steps for your brand, and the app's first screen repeats them
  under "Does this phone keep going offline?". For **Vivo**: Settings > Battery > Background power consumption
  management > PayTrace > "Allow high background power consumption", turn on Autostart, and lock PayTrace in the
  recent-apps screen. For **OnePlus**: Battery optimization > Don't optimize, App > Battery usage > Allow background
  activity, switch off "Sleep standby optimization" and "Deep optimization", and lock PayTrace in recent apps.
- **One-tap settings:** on Vivo, iQOO, OnePlus, Oppo, Realme, Xiaomi, Huawei, Samsung, Tecno, Infinix and itel phones,
  the setup page and the app's first screen have an **Open the autostart page** button that jumps straight to your
  phone brand's own page, so you don't have to hunt through menus. If a model doesn't have that page, it opens
  PayTrace's normal settings page instead.
- **Messages waiting to send** are now sent the moment the phone's internet comes back, instead of waiting up to
  15 minutes. The dashboard hears from the phone at the same moment.
- **SMS app mode (optional, for phones used only for payments):** on the app's first screen, tap **Turn on SMS app mode**.
  PayTrace becomes the phone's messaging app. Android sends it every message first and phone brands almost never stop the
  messaging app, so payment messages keep arriving with the screen off. The app then has a **Messages** tab where you can
  read conversations, reply, send new text messages, and mark messages as seen (opening a conversation marks it as read;
  notifications also have a **Mark as read** button). The trade-off: picture messages (MMS, group pictures) are not
  supported, so a phone in this mode will not receive them. Other messages (bank codes, friends) still arrive as
  notifications from PayTrace. The first time you send, Android asks to allow sending messages. To go back, tap **Choose
  another messaging app** and pick Google Messages. The Phones page shows "SMS app mode" for phones that use it.
- **The first time you finish setup**, the app asks once "Make PayTrace this phone's SMS app?". Say **Yes** on phones used for
  payments. If you say "Not now", a reminder with the same button stays at the top of the first screen.
- **Extra-strong keep-alive** (Settings tab, on by default): a backup alarm every 5 minutes that phone brands almost never
  cancel, so PayTrace is restarted if the phone stops it. It shows a small alarm icon in the status bar and may show
  "next alarm" on the lock screen. PayTrace's notice is now shown normally in the status bar (no sound), and comes back
  straight away if someone swipes it away.
- The Phones page shows "The phone stopped PayTrace N times (last time for X min)" when this has happened, so you can
  see whether the settings fixed it (the number should stop growing).
- When you first open the app, it shows a **setup page** that lists every permission and setting it needs (read and
  receive SMS, notifications, "run in the background without limits", and on Vivo, OnePlus, Oppo, Xiaomi, Samsung and
  similar phones, "auto-start"). The app stays locked until all are done. If one is later switched off, the app's
  notification says "Action needed".
- Keep the phone **plugged in**: checking in every 30 seconds uses more battery than before.
- The red strip also appears if **monitoring is switched off** or **SMS permission was removed**.
- The free Supabase plan covers about 5 phones at this check-in rate. More than that would need the paid plan; ask first.

## Step 6: Wake-up messages from Firebase (optional, free, for phones that keep getting stopped)

Some phone brands (Vivo, Oppo, Xiaomi and others) stop PayTrace when the screen is off. Firebase is Google's free
message service. With it set up, when the server notices a phone has gone quiet (about 100 seconds) it sends that phone a
high-priority wake-up message, and Android starts PayTrace again. It is not a guarantee: if the phone's own settings fully
block the app (autostart off, app force-stopped), the message is blocked too, so keep the battery steps above done.

1. Go to the Firebase website, sign in with your Google account, and **Add project** (any name, for example "PayTrace";
   you can turn Google Analytics off).
2. In the project, tap the Android icon to **Add app**. Android package name: `com.paytrace.app`. Skip the other fields.
3. Download **google-services.json** from that screen. In your GitHub repository go to Settings > Secrets and variables >
   Actions > **New repository secret**. Name: `GOOGLE_SERVICES_JSON`. Value: open the downloaded file in a text editor,
   copy everything and paste it. (This file is not a password, but it is kept out of the public code.)
4. In Firebase: Project settings (gear icon) > **Service accounts** > **Generate new private key**. This downloads a file
   that **is** a password. Do not send it to anyone, and do not paste it in chat. Tell Claude "ready for the key", and a
   private box will open in which you paste the file's whole text; only the server stores it (name:
   `FIREBASE_SERVICE_ACCOUNT`).
5. Build the app again (any change to the app, or "Run workflow" on the Build Android APK page) and install it on the
   phones. The run summary should say "Firebase wake-up pushes: **included**". Each phone's card on the Phones page shows
   "Wake-up messages: ready" once it has registered.

## The phone-settings guide in the app

On first opening, and under **Settings → Keep this phone running**, the app walks through the phone settings for your brand,
**in Bangla first** (a **বাংলা | English** switch at the top changes it and the phone remembers the choice; every Bangla line is listed in
`docs/guide-bangla.md` for proofreading), one card each: **Where** to find it, what to **Choose**, what **Not** to choose. Menu and option names stay in English inside quotes (the phone's own screens are usually in English); Bangla explains around them.

- **Open this page** opens the right screen. If it opens the wrong screen, or nothing, tap **Not the right page? Try another**: the app
  moves to the next place (the phone brand's own page, then Android's page, then PayTrace's own app page, then the phone's Settings,
  which every phone has). It always tells you which page it opened.
- **Phone check** (top of the guide) shows what Android itself reports: battery optimisation, background limit and app standby. Cards
  about battery optimisation tick themselves ("The phone confirms this one") once it is really off. Other cards you tick yourself with
  **I did this**, because phone brands hide those settings from apps.
- **Screen-off test** (bottom) proves it works: press **Start the 10-minute test**, lock the phone and leave it. When you open PayTrace
  again it says **Passed** (PayTrace never went quiet with the screen off) or **Failed** (the phone stopped it: do the cards again).
  The result also appears on the dashboard's Phones page ("Screen-off test passed" or a warning), so you can see which phones are proven.

Example (Vivo): Settings → Battery → Background power consumption management → PayTrace → choose **Allow high background power
consumption**, not "Optimized". The app stays on the setup page until every card is done.


## Step 7: Accept deposits on your websites

1. **Phones tab:** on each phone press **Add a number**, choose the provider, type the wallet number that phone receives money
   on, and choose how customers pay it: *Customer sends money*, or *Customer cashes out at this agent*. You can switch a number
   off without deleting it. Customers are only ever shown numbers from phones you approved.
2. **Websites tab:** press "Add website and make key" and copy the key. Then on that website's card set its result address and result page look.
3. In **Where to send payment results**, pick that key and type the https address on your website that should receive "paid"
   messages. Copy the signing secret that appears (shown once) and give it to your developer.
4. Press **Copy deposit instructions for the developer** and send them, with the key, to whoever builds your site.
5. Try it with a small real amount: the developer creates an order, you open the pay link on your phone, pay, paste the TrxID.
   The order should show as paid in the **Orders** tab (source: *Website deposit*).

Held payments (wrong amount, wrong phone, late) show in **Review**; approve them by hand once you have checked.

Optional: on a website's card on the **Websites** tab, "How should this site's result page look?" lets you pick how the screen after Confirm looks (six
looks). Leave it on Automatic and every site gets its own look. "Preview the looks" shows them all.


## Step 8: Partner commission (people who provide bKash, Nagad, Rocket or Upay accounts)

A partner is a person whose phone (running the PayTrace app) receives money for you through their agent account (Cash Out) or
personal account (Send Money). They earn a **percentage of the day's total** that comes through their phone. PayTrace only
records and calculates this; **you pay partners yourself** and record the payout.

1. **Phones tab → the partner's phone → Partner commission.** Type the percentage for each provider (bKash, Nagad, Rocket, Upay)
   and each kind: **Cash Out (agent account)** and **Send Money (personal account)**. Leave a box empty to keep its rate, type 0 for
   none. Pick the day the new rates start (default today); earlier days keep the rate they had. Press **Save rates**.
2. Switch on **Show earnings in this phone's app** if the partner should see their earnings in their PayTrace app. It appears as an
   **Earnings** card on the app's Home tab (today, this month, the last 7 days, their rates, what is still to receive). Phones with the
   switch off look exactly as before. The phone needs the app version that has the card.
3. **Commission tab:** see each partner's earned, paid and still-owed amounts, and the day-by-day rows (day, phone, provider, kind,
   the day's total, the rate that applied, the commission). **Download CSV** for your own records.
4. When you pay a partner (bKash, Nagad, bank or cash), record it under **Payouts you made** (partner, amount, date, a note such as the
   TrxID). A wrong entry is **voided**, never removed.

How it is counted: a day runs 12:00 AM to 11:59 PM Bangladesh time. Only payments counted in your money totals earn commission
(matched, unmatched and tracked-only Cash Out receipts); payments held in **Review** earn it once you approve them. Only Cash Out
and Send Money messages earn commission, not other message types.


## Step 9: Jobs for agents (the "কাজ করুন এখনই" box)

An **agent** is one wallet on a phone: its bKash, its Nagad, its Rocket or its Upay. When an agent's own balance reaches your amount
(10,000 Tk by default), that agent gets a job on the phone: what to do, **how urgent it is** (Urgent by default), and **your Trust Wallet
address with its network (BNB Smart Chain)** to send to.

1. **Jobs tab → The default job.** Switch **Jobs are on**, check the amount (default 10,000 Tk) and **How urgent** (Urgent), and write what the
   agent should do. You can write `{agent}`, `{balance}` and `{provider}`; each agent sees their own name, balance and wallet type there.
2. Paste your **Trust Wallet address** (it starts with `0x` and is 42 characters; PayTrace refuses anything else, so a mistyped address is
   caught before an agent sees it). The **Network** is filled in as *BNB Smart Chain (BEP20)*. The preview shows what the agent will see.
3. **Agents** (further down the same page): one card per agent. Open **This agent's job** to give that one agent its own description,
   urgency, wallet address or network, or a name (for example "Karim") that appears on the phone. Anything left empty uses the default.
   Switch an agent off to give it no job at all.
4. On the phone (Home tab) each agent that has reached your amount gets its own card, most urgent first: **কাজ করুন এখনই**, the agent's name and
   balance, an urgency label (red = Critical, orange = Urgent, calm = Normal), your description in a box, the wallet address with a **Copy**
   button, the **network** with a warning to send only on that network, and **I sent it**. It shows within about a minute while the app is open.
   The Home icon shows how many jobs are waiting.
5. The agent does the work outside the app (PayTrace never moves money), then taps **I sent it** and types the **exact amount sent** and the
   **P2P charge**. PayTrace remembers the wallet's last balance and expects it to have dropped by exactly that. The job hides and a **yellow**
   card says *Waiting for confirmation*. When the **next Cash Out message** for that wallet arrives, PayTrace checks it:
   the balance in that message, minus the cash-out amount and its commission, must equal the old balance minus the amount sent minus the charge.
   - **Match: green, Verified.** Nagad and Rocket print their commission, so the match is exact. bKash does not, so a normal bKash commission
     (0.30% to 0.60% of the cash-out) counts as a match; a typing slip smaller than that can slip through, so compare with your own wallet history
     when it matters.
   - **No match: red.** The agent can **fix the numbers once**. If they still do not add up it goes to you.
   - **Jobs tab → Sent-money checks** lists every send with its result and how far off it was. For the red ones you can **Accept** (after checking your
     own wallet history) or **Reject**.
   The job comes back with the next balance message if the balance is still at or above your amount. Only a Cash Out message **after** the send
   can confirm it, and only one send per wallet can wait at a time.
6. **The phone rings.** When a job appears, the phone plays an alarm sound and vibrates for **20 seconds**, and shows a notification
   (**কাজ করুন এখনই**, the agent, the balance, and URGENT or CRITICAL) even when the PayTrace app is closed. Tapping the notification opens the job.
   If the job is still not done, it rings again every **10 minutes**. The agent can switch the sound off, or test it, under **Settings → Ring
   when a job appears**. The sound follows the phone's **alarm volume** (not the ringtone volume) and rings even when the phone is on silent,
   but not in Do Not Disturb.

**Clean Home screen.** The phone's Home shows the **last 3 days** of sends as small rows (green Verified, yellow Waiting, red Check / With owner / Rejected); ones still
waiting or needing your decision stay until settled. The phone's **Earnings** tab (only for phones where you switched earnings on) shows what is
**due** (earned minus paid), this month's commission from day 1 to the last day, and only the payments of the **last 3 days**.

The balance is the one printed in that wallet's newest payment message. If an agent sends money without any new message arriving, the
balance does not change by itself, which is why Done exists. The phone needs the newest app build. Two agents using the same wallet type on
the same phone share one balance, because the messages do not say which account they belong to. The ring is sent along with the phone's normal 30-second check-in, so it
arrives within about 30 seconds of a new balance message, and only while the phone is on, online and PayTrace is running. Always send a small
test amount to a new wallet address first.

## Step 8: USDT deposits (BEP20 and TRC20), no phone needed

1. Open the dashboard's **Crypto (USDT)** page.
2. Type **Taka for 1 USDT** (your rate, for example 125). Websites send amounts in taka; PayTrace turns them into USDT at this rate. Open orders keep the rate they were made with.
3. Switch on **BNB Smart Chain (BEP20)** and/or **TRON (TRC20)** and paste your **receiving address** for each (BEP20 starts with `0x`, TRC20 with `T`). Use an address
   of a wallet you control (for example Trust Wallet). **Only the public address goes here. Never type a seed phrase or a private key into PayTrace or send one to anyone.**
4. Press **Save settings**. A website then asks for `provider: "usdt_bep20"` or `"usdt_trc20"` (see the Websites guide).
5. The customer's page shows the exact USDT amount (for example 10.0137) and your address. PayTrace looks at the blockchain **once a minute** and marks the order
   paid when exactly that amount arrives (BEP20 after about 45 seconds of confirmations, TRC20 once TRON confirms it). The website is told through the usual webhook.
6. **If a customer sends the wrong amount, or too late:** the transfer is not matched automatically. It waits on the Crypto page, where you can **Pay order** (pick the order) after checking, or **Ignore** it.
7. Optional free keys, only if the free public servers become slow: `TRONGRID_API_KEY` (free account at trongrid.io) and `BSC_RPC_URL` (your own node address). Set them in Supabase,
   Edge Functions, Secrets, in the private prompt. Without them PayTrace uses the free public servers.
8. Test with a small real transfer first (the smallest deposit is 500 taka). Check that the order turns paid, the transaction hash shows on the Crypto page, and your website received the webhook.

PayTrace only reads the blockchain. It never holds keys or moves your USDT. Customers pay the network fee themselves.


On the Websites page each site can also choose how its USDT payment page looks (six looks, section 2b). Classic is the original; Automatic gives each site its own fixed look.

## The download link for the app (no GitHub login)

**This link always gives the newest app:**

`https://github.com/alexzanejk/paytrace/releases/latest/download/paytrace.apk`

Open it in the phone's own browser, tap through Android's "download anyway" warning, then tap the file to install.
No GitHub account, no signing in, no zip file to unpack.

It is made automatically by the build: every build that runs from `main` **and** uses your permanent key attaches its
APK to a release of this repository. The build's summary page prints the link. A build with the temporary key is
never published, because Android would refuse to install it over the app already on the phone.

There is nothing secret in the APK. The app has no password of its own: a phone gets in only by pairing, which shows
a code that you approve on the dashboard's Phones page. Somebody who installs this app can see nothing of yours.

The older way still works if you ever need it: the repository's **Actions** tab, open the newest **Build Android APK**
run, then **Artifacts** → `paytrace-apk`. That one needs a GitHub login and gives a zip.

## Phone controls from the dashboard (2026-11-02)

On each approved phone's card, above the balance buttons, five buttons that need no wallet and move no money:

| Button | What the phone does | Use it when |
|---|---|---|
| **Restart PayTrace** | Stops and starts PayTrace's always-on service and re-arms its safety nets | The phone shows Online but nothing arrives from it |
| **Read inbox now** | Reads the phone's SMS inbox right now (normally every 5 minutes) | "Did we miss a message?" |
| **Send waiting now** | Sends every message still waiting, including ones that failed only for lack of internet | After the phone's internet was down |
| **Wake screen** | Turns the screen on and keeps it on for two minutes | You want to look at it over AnyDesk |
| **Ring** | Sounds the alarm tone for 20 seconds, with a notice saying the dashboard is looking for the phone | A partner needs to notice the phone |

The phone takes it within a second or two (the wake-up push), or on its own 30-second beat at worst, and the line under
the buttons says what happened.

**What no button can ever do, because Android gives no app the power:** switch a phone on from off, reboot it, or
turn Wi-Fi / mobile data / flight mode on or off. A phone that is off needs a hand on its power button.

## Reading the dashboard: the words, and how they match Admin Hub (2026-11-03)

PayTrace is Admin Hub's payment automation, so the two now use the same words. The three money pages tell one story:

1. **Deposit orders** — money that is *expected*. A player pressed Deposit on one of your sites (or you typed an order in).
2. **Transactions** — the SMS that *arrived* in a gateway wallet (bKash, Nagad, Rocket, Upay). This is the money that is really there.
3. **Review** — an SMS arrived but matched no order exactly, so a person decides: **Credit to order** or **Ignore**. While it waits here, Admin Hub shows the player's deposit as **HELD FOR REVIEW**.

Each page opens with a short "what is this page" box (close it with the X; it stays on the **Help** page). Hover any status to read what it means.

| On Transactions | Means | Admin Hub shows |
|---|---|---|
| Credited to order | It paid a deposit order | VERIFIED |
| Received, no order | Money came, nothing was waiting. Not a problem | VERIFIED |
| Agent cash-out | A player paid through your agent number | VERIFIED |
| Held for review | Needs your decision on the Review page | HELD FOR REVIEW |
| Ignored | You decided it pays nothing | UNVERIFIED |

Deposit orders use Admin Hub's own approval words: **Waiting**, **Paid**, **Held for review**, **Expired**, **Cancelled**. Expired ones (most website deposits are abandoned) are hidden by default; the chips at the top show the count of each and filter with one click.

**What PayTrace never does:** approve or reject a player's deposit. That is Admin Hub's decision. PayTrace only says whether the money arrived.

Admin Hub has an English / 中文 switch; PayTrace is English only for now (your choice on 2026-11-03). A matching 中文 switch can be added later.

## Balance checks and sending money are switched on the dashboard (2026-11-03)

On the dashboard's **Phones** page each approved phone has a box called **What the dashboard may do with this phone**:

- **Check the balance and read the statement**: ON by default. It only reads.
- **Send money from this phone**: OFF by default. It also needs a daily limit above zero on the Jobs page.

The phone follows the switch within about 30 seconds and the box tells you when it has. The **Check balance** buttons are on the same page. These switches no longer exist in the phone app, so nobody can change them by mistake there. Phones need the new app build to follow the switch; until then they keep their old on-phone switches.

## Wallet numbers and SIMs in the phone app (2026-11-03)

In the app's Settings, under "Your wallets", tap bKash, Nagad or Rocket, type that wallet's number and press **Save and find its SIM**. The app asks the phone which SIM has that number (first Android's own record, then the operator's "my number" code on each SIM) and chooses SIM 1 or SIM 2 by itself. If it cannot tell, it says so and you pick the SIM yourself. The dashboard's Phones page then shows, under Phone health, which number is bKash, Nagad and Rocket on each phone and which SIM it is in.

## Cash Out, Cash In and B2B per wallet (2026-11-03)

Each phone's card on the Phones page has a table per wallet for the chosen day (12:00 AM to 11:59 PM Bangladesh time): Received and Cash Out came in; Cash In and B2B went out. Hover a heading to see what is counted. Two honest limits: a cash-in sends no SMS, so only cash-ins PayTrace knows about are counted (told from the dashboard, or reported by a partner and verified); and only Rocket's B2B message is recognised so far.

## Manual cash-in from the dashboard (2026-11-04)

On a phone's card, under the cash-in section, type the exact amount (100 to 50,000 Tk, paisa allowed) or tap a quick amount, choose one of your saved cash-in numbers for that wallet (saved on the Jobs page under Cash-in jobs; money can only go to a saved number), press Send and confirm the sentence. The phone walks the wallet's own Cash In menu and types the PIN only when the wallet's screen shows that number and that amount. Three things must be on first: the daily cash-in limit on the Jobs page (0 means off), "Send money from this phone" in the phone's dashboard box, and the phone must be awake and unlocked. The automatic cash-in jobs for partners (balance above the threshold → "I did it") keep working as before.

## Lock the phone app's Settings with an admin code (2026-11-03)

The phone app's Settings tab holds the saved wallet PINs, the SIM choice and the keep-alive options (the balance and send-money switches are on the dashboard). An admin code stops anyone from changing them by mistake.

1. On each payment phone open PayTrace, go to **Settings**, and find the **Admin code** card at the top. Choose a code of 6 to 12 digits and type it twice. Easy codes such as 111111 or 123456 are refused.
2. From then on Settings is read-only. A short summary shows what is ON or OFF. To change anything, type the code under **Unlock**. It stays open for 5 minutes, and closes at once when you leave the Settings tab.
3. After five wrong tries the app makes you wait 5 minutes, and the wait doubles with every further five wrong tries (at most 6 hours).
4. Keep the code in a password manager. **It is not the wallet PIN** and must be different from it.
5. If you forget the code: Android settings > Apps > PayTrace > Storage > **Clear data**, then pair the phone again and re-enter its wallet PINs. There is no remote reset.
6. The lock does not stop someone from uninstalling the app or clearing its data. It only protects against accidental changes.
7. The dashboard's **Phones** page shows each phone's state: "Settings locked", "Settings not protected: set an admin code in the app", "Balance checks OFF on the phone" and "Sending money ON". A phone on an older app build shows none of these.

## Step 9: App updates inside the app

After this is set up, every new build is published automatically, and each phone shows **"Update available"** at the top of the app. The partner taps **Update now**,
then **Install** on Android's own screen. Android always asks for that last tap; a normal app cannot install silently.

**One-time setup in Cloudflare and GitHub (about 10 minutes):**
1. Cloudflare, **R2 Object Storage**, **Create bucket**, name it `paytrace-app`.
2. Open the bucket, **Settings**, **Custom Domains**, **Add** `app.xn--bnq875cj52amsb.click` (this is `app.` plus the web form of your domain). Wait until it says Active.
3. R2, **Manage API tokens**, **Create API token**, permission **Object Read & Write**, limited to the bucket `paytrace-app`. Copy the Access Key ID and the Secret Access Key (shown once) and your **Account ID**.
4. GitHub, the repo's **Settings**, **Secrets and variables**, **Actions**, add four secrets with exactly these names: `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET` (value `paytrace-app`).
   Never paste these values into a chat.

**How it works:** each build that uses your permanent key and runs from `main` uploads `paytrace-<number>.apk` and a small `latest.json` to the bucket (the app file first, the small file last).
Builds without the permanent key, or without these four secrets, are never published. The words partners see under "Update available" come from the first lines of `android/release-notes.txt`; edit that file before a build.

**On each phone, once:** the first time, Android asks to allow PayTrace to install apps ("Install unknown apps"). Tap Allow, go back, tap **Update now** again.
The first phones need the new app installed by hand once (this build); after that they update themselves. Phones check for a new version when the app is open and about every 6 hours in the background, and show one quiet notification the first time.

**Check it works:** the build's summary page in GitHub says "Download bucket: published version 1.0.N". Open `https://app.xn--bnq875cj52amsb.click/latest.json` in a browser; you should see the version number.
The Phones page then shows which phones are behind, using the **Newest phone app** number (type the new build number there after each build; automatic filling comes later).

## Step 10: Nagad balance check from the dashboard (test version)

The dashboard can ask a phone to read its Nagad balance by itself. The phone opens the Nagad menu (`*167#`), types the PIN and reads the balance. **It never sends money.** Nothing is run until you press the button.
This is the first test version: it has not been tried on a real phone yet, so try it on **one** phone first, with the screen on.

**On the phone (once), in the PayTrace app, Settings, "Nagad balance check from the dashboard":**
1. **Accessibility:** tap "Open Accessibility settings", find "PayTrace balance check" and switch it on. On OnePlus, Redmi and other new phones the name may be **grey** and refuse to switch on (Android blocks this for apps installed outside the Play Store). Fix, once per phone: tap the grey name once and press OK; then in the PayTrace card tap **Open PayTrace's app page**, tap the **three dots at the top right**, choose **Allow restricted settings** and confirm (PIN or fingerprint); go back to Accessibility and switch it on. The three-dots entry only appears after you have tapped the grey name once.
2. **Phone calls:** tap Allow (the app needs it to open `*167#`).
3. **SIM:** choose which SIM has Nagad (SIM 1 or SIM 2).
4. **PIN:** type the Nagad PIN on the phone and tap Save PIN. It stays encrypted on that phone only. It is never sent to the dashboard, and never type it anywhere else.
5. **Switch:** turn on "Let the dashboard check the balance".
6. Press **Check Nagad balance now** on the phone first. Keep the screen on and watch. You should see the menu open and close, then "Last check ... Nagad balance Tk ...".

**On the dashboard:** open Phones, find that phone and press **Check Nagad balance**. The phone picks it up within about 30 seconds and the answer appears next to the button.

If it stops, the message says why (for example "The Nagad menu looked different from what PayTrace expects, so it stopped. Nothing was sent."). Send me that message.
The PIN will not be retried after a wrong PIN, so a mistake cannot lock the wallet by repetition. Change the PIN after testing, because it was visible in your recordings.

**Update (2026-11-01): the check now goes straight to the phone network.** PayTrace sends one code (`*167*6*1*<PIN>#`) through Android's own USSD request and reads the answer. Nothing opens on the screen, so the dialer, the Call button and the SIM pop-up are no longer needed, and **Accessibility is only a backup** (switch it on only if the check does not work without it on a phone). What the phone needs: step "Allow phone and SIM access", the SIM choice, the PIN and the switch. Two checks in a row must be about a minute apart (the network keeps a menu open after an answer). bKash and Rocket will follow once their menu steps are known.

**If Accessibility is needed on an OnePlus/Redmi (grey switch) and the three-dots menu does not show "Allow restricted settings":** it can be unlocked from a computer, once per phone. Install Tailscale on the phone and on the computer, sign in with the same account on both, turn on Developer options, Wireless debugging, tap "Pair device with pairing code", then on the computer (use the phone's Tailscale address, not the Wi-Fi one):
`adb pair <tailscale-ip>:<pairing-port>`, then `adb connect <tailscale-ip>:<port>`, then
`adb -s <tailscale-ip>:<port> shell appops set com.paytrace.app ACCESS_RESTRICTED_SETTINGS allow`.
Turn Wireless debugging off afterwards and keep 2-step verification on the Tailscale account (it can reach every phone you add).

**bKash (agent menu) works the same way, but one menu at a time.** In the card choose **bKash** at the top, then do the same steps for it (its own SIM choice and its own PIN). PayTrace asks bKash for `*247#`, answers `4` then `1`, gives the PIN once, and reads "Current balance". On the dashboard each phone now has **Check Nagad balance** and **Check bKash balance**. bKash does not accept the whole check as one code; if this phone's network does not let PayTrace answer the menus directly, it falls back to the dialer way (which needs Accessibility, see above).

### Setting up a phone for the balance check (2026-11-01, tested on the owner's Redmi)

Android switches PayTrace off in Accessibility settings **every time the app is updated**, because the app is installed
from a file and not from a store. On a phone that needs the dialer way, the balance check then stops working until
someone notices. One command per phone, **once ever**, lets PayTrace put itself back. Do this on every phone.

**1. On the phone, first install the newest PayTrace** (Settings, Check for updates). The command below only works on
build 92 or newer, because older builds do not ask for that permission at all.

**2. On the phone, switch on:**
- **Developer options:** Settings, About phone, tap the version seven times.
- **Wireless debugging:** Settings, Developer options, Wireless debugging (also fine over Wi-Fi at home, but for a phone
  somewhere else it needs **Tailscale** on the phone and on the computer, signed in with the same account).
- **Xiaomi, Redmi and POCO only:** also **"USB debugging (Security settings)"** — "Allow granting permissions and
  simulating input via USB debugging", a few rows below the ordinary USB debugging. It needs a Mi account and the
  phone's **mobile data** on (Wi-Fi is not enough). Without it the command below is refused, whatever else you try.
  After switching it on, turn Wireless debugging off and on again, or the computer keeps the old, refused session.

**3. On the computer** (the port is on the phone's Wireless debugging screen and changes every time; the address is the
phone's Tailscale address for a phone somewhere else, or its Wi-Fi address at home):

```
adb pair <address>:<pairing port>          # only the first time, type the 6-digit code from the phone
adb connect <address>:<port>
adb -s <address>:<port> shell pm grant com.paytrace.app android.permission.WRITE_SECURE_SETTINGS
adb -s <address>:<port> shell dumpsys package com.paytrace.app | grep -i write_secure
```

The last line must say `granted=true`. (A second line saying `granted=false, userId=10` is the phone's separate second
space and does not matter.) If it says `granted=false`, the Xiaomi switch above is not really on, or the phone needs to
be restarted and Wireless debugging switched on again.

**4. Switch Accessibility on by hand this one time** (Settings, Accessibility, Downloaded apps, PayTrace balance check).
If the name is grey, run `adb -s <address>:<port> shell appops set com.paytrace.app ACCESS_RESTRICTED_SETTINGS allow`
first. From the next app update on, PayTrace switches it back on by itself and no computer is needed again.

**5. Turn Wireless debugging off** on the phone when you are done.

What that permission is used for: PayTrace adds **its own** balance-check service back to the Accessibility list, and
writes no other setting. Without the permission nothing happens and the switch is flipped by hand as before.

### Deposit numbers: pick them from the phone (2026-11-04)

The number a customer is shown on the pay page comes from **Phones → the phone's card → Deposit numbers**, never from
the phone app. Once a wallet's number is saved in the phone app (Settings, the wallet row), the dashboard card lists it
under "Saved in the phone app, not a deposit number yet" with two buttons: **Add as Cash Out (agent)** or **Add as Send
Money**. One tap and customers can be sent to it. A number must be the full 11 digits starting with 01; the page shows an
amber "Deposit numbers need attention" box when a wallet has no live number or a saved number is not a real number
(that is what happened on 2026-11-04: a 10-digit Nagad number was shown to 89 customers). A phone that was removed and
paired again starts with no deposit numbers: add them on its new card.

### Xiaomi and Redmi need one more permission (2026-11-02)

**Other permissions → "Display pop-up windows while running in the background".** There is a button for it on
PayTrace's own card (Settings, Balance check). This is what made the Redmi work: without it MIUI quietly refuses to
show the dialer, so the run says "dialer opened" and then nothing happens at all. **It may need setting again after
an app update**, so check it whenever you install a new build on one of those phones.

With it on, all three phones — Vivo, OnePlus and Redmi — wake themselves and run a dashboard command with nobody
touching them.

If a phone still does nothing, two other things can cause the same silence, and PayTrace now tells them apart instead
of just timing out:

* **Accessibility says on, but the phone never started it.** The app's card shows a red line, and a dashboard command
  gives up after six seconds saying so. Fix: Settings, Accessibility, Downloaded apps, switch PayTrace OFF and ON again.
  **Why it happens (found on the Redmi Note 10 Pro, 2026-11-04):** Accessibility shows "This service is malfunctioning" /
  "Not working" when the phone killed PayTrace while the service was running (MIUI stopping it in the background, a flat
  battery). Android then refuses to restart the service until someone switches it OFF and ON. **On a phone with the adb
  grant above, PayTrace now does that by itself** within about 30 seconds (the card says "repairs so far" and keeps a short
  self-repair log; there is also a **Repair now** button), and the Phones page shows "Accessibility service not running"
  while it is dead. The real fix is still to stop the phone killing PayTrace: Autostart, Battery saver "No restrictions",
  lock the app in Recents, keep the phone charged.
* **Android's "restricted settings" block**, which it puts on apps installed outside a store. Fix: PayTrace's app page,
  three dots at the top right, "Allow restricted settings", confirm, then switch it on in Accessibility again. The app's
  warning has a button to that page. **From the build that "installs updates the way app stores do" onwards**, updates made
  with the app's own **Update now** button should no longer bring this block back, so it is needed once per phone (the
  first install from a downloaded file still gets it). An APK installed by opening the downloaded file again (from the
  download link or a file manager) is still marked restricted: update from inside the app instead.

### Rocket joined the dashboard's phone commands (2026-11-02)

From your own two recordings. Rocket's agent menu is `*322#`:

    1.Cash-In  2.Cash-Out  3.Registration  4.Payment  5.My Acc  0.LogOut
      -> 5 (My Acc) -> 1.Balance  2.Statement  3.Change Pin  4.Account No  ...
        -> 1 -> "Enter Your 4-digit PIN" -> "Your A/C balance: Tk 546.59, Available balance: Tk 546.59."

So each phone's card now has **Check Rocket balance** and a Rocket block under cash-in and under the statement, beside
Nagad and bKash. Set Rocket's own SIM and its own PIN in the phone's app (Settings, Balance check, choose **Rocket** at
the top): each wallet keeps its own.

**One thing is weaker on Rocket, and you chose it knowingly.** bKash and Nagad show the number and the amount again
right before asking for the PIN, and PayTrace refuses to type the PIN unless both match what you asked for. Rocket's
PIN screen says only "Enter Your 4-digit PIN" and nothing else, so there is nothing to check against. PayTrace still
types the number into Rocket's own "Enter Mobile/Account No" box and the amount into "Enter Amount", and it still stops
if that PIN screen shows any OTHER number or amount — but if it ever misread one of those two screens, Rocket would not
catch it. **For large amounts, prefer bKash or Nagad.**

### The phone must not have a screen lock (2026-11-02)

**Take the screen lock off every payment phone** (Settings, Security, Screen lock, **None**). This is not a small point:
the wallet's menu is drawn by the phone's **own dialer**, which sits behind the lock screen, so while a phone is locked
the dashboard cannot check a balance, send a cash-in or read a statement. Android does not let any app open a locked
phone — that is the whole purpose of a lock screen, and no amount of code gets past it.

With no lock (or "Swipe", which protects nothing), PayTrace wakes the phone by itself and pushes the lock screen aside,
so a command works with the screen off and the phone lying on a table. With a PIN, pattern or fingerprint the command
now stops straight away and the dashboard says so, instead of waiting a minute and a half and failing for no stated
reason. The app's own Settings card shows a red warning while a phone has a lock, with a button to the right page.

These are dedicated phones that hold agent wallets. Keep them physically safe; the screen lock is what you give up.

### Reading the balance straight from the phone (2026-11-02)

What the owner's Redmi proved: Nagad **does** answer the direct request with the balance ("Balance: Tk ...", then
"0. Main Menu"), but because that answer offers a next step the network keeps the menu open, and **Android passes an app
only the answers that close it**. PayTrace is told "failure code -1" and never sees the words. That is an Android rule, it
cannot be changed, and it is why the direct way failed on every phone and every try while the same code dialled by hand
worked.

The words are in the phone's own radio log all the same. A phone given one more permission, the same way as the other one,
reads them itself. Then no menu has to be opened, no screen has to be awake and Accessibility is not needed at all:

```
adb -s <address>:<port> shell pm grant com.paytrace.app android.permission.READ_LOGS
```

Only the balance is taken out of those lines. Nothing else is kept, written into the step log or sent anywhere, because the
dialled code — PIN included — is on them too. Without the permission nothing changes and the dialer way is used as before.

**Not known yet:** whether every phone writes the answer where PayTrace can read it. The Redmi (MediaTek) does. The Vivo and
the OnePlus have another kind of chip and may not, and Android 13 may ask the person once before an app may read the log. If
a phone does not, it moves itself to the dialer way as before. Try the check once per phone and look at "Show what happened":
"balance read from the phone log" means it worked.

**Change the wallet PINs after testing.** The dialled code, with the PIN in it, is written into the phone's log by the phone
itself, and the recordings made during the tests show it too.


## Late payments and the Review page (2026-11-04)

Deposit orders now stay open for 40 minutes (sites can ask for up to 60). If a customer's SMS arrives after the order's time ran out,
PayTrace still credits it for up to 24 hours, as long as the payment was made while the order was open. A payment that was made
*before* the order existed is held with the reason "paid before the order was created" (an old receipt, maybe somebody else's).

On **Review** there is a new group, **Paid after the order expired**: the order is already picked; press *Credit to order* if the
payment is real. Orders that expired up to 48 hours ago can also be chosen in the order list. When you *Ignore* a held payment,
the order it was holding is cancelled and the website is told.

Two more kinds of message now reach Review: a bKash "Cash In ... from" (money put INTO your wallet by an agent: credit it if a customer
paid at an agent counter, ignore it if it was your own top-up). B2B transfers, agent cash-ins, bill and merchant payments and loan
repayments are kept only so the balance adds up; they never credit anyone.

On **Phones > Deposit numbers** each number shows how many orders were shown that number in the last 24 hours, how many customers typed a
TrxID and how many paid. "Customers say they paid but nothing arrived" means the number is probably wrong or the phone is off.


## Held payments are checked with the phone itself (2026-11-04)

When a payment is held because the wallet balance in the SMS does not follow the previous message, PayTrace no longer waits for
you. It asks the phone that received the SMS to read the wallet's live balance; if that equals the balance printed in the SMS and
no newer message has arrived, the payment is real and is released and credited at once. If money has moved since, the phone
fetches the wallet's own statement and PayTrace looks for an entry of that amount coming in on that day. You get a Telegram
message either way. On Review, each held payment shows what the phone found and a **Check with the wallet** button to ask again.

For this to work the phone needs what every dashboard command needs: balance checks allowed on the Phones page, the wallet PIN
saved in the app, the screen unlocked (no screen lock), and on Xiaomi/Redmi the pop-up permission. Nagad's statement has not been
seen yet, so for Nagad only the balance step can confirm a payment for now; bKash can use both.


## Crediting by hand, and cancelling (2026-11-04)

*Credit to order* on Review now refuses a payment that arrived on a different wallet than the order (a bKash receipt cannot pay a
Nagad order). If the amount differs from what the order asked, PayTrace credits what was really paid and tells the website that
amount; the confirm box says so before you press it. Orders can no longer be changed by hand in the database from the dashboard
login: *Cancel* on Deposit orders goes through its own checked step, and only a matched payment can ever make an order paid.

A payment SMS that prints no balance is now held like a broken chain (every real receipt prints one), and the phone check decides it.

## When a website rejects PayTrace's result messages (2026-11-04)

Every time a deposit is paid, held, expired or cancelled, PayTrace sends the website a signed result message (the
"webhook"). If the site's server answers with an error, PayTrace tries again 7 more times over about a day, then stops.

What is new:
- **Websites page, under each site's result address:** "Last 7 days: N delivered, N given up, N still trying", and a
  list of the messages that failed, each with the site's answer in plain words (for example "HTTP 400, the site
  rejected the message as bad request") and a **Retry** button. **Retry all** re-queues every failed message of that site.
  PayTrace sends again within a minute.
- **Telegram:** you get one message when a site has failed 3 times in a row (about 20 minutes of trying) and one when
  PayTrace gives up, at most once an hour per site.

What to do: show the answer to the site's developer. 400 and 405 usually mean the address is wrong or the site's code
does not accept the message; 401 or 403 means the wrong signing secret; "could not connect" means the site is down.
Press Retry once it is fixed. Nothing about the order itself changes: the money is credited in PayTrace either way,
only the site's own record was missing the result.

## An SMS PayTrace could not read (2026-11-04)

Sometimes a wallet sends a message in a layout PayTrace has not seen before. Such a message is kept on the **Activity
log** page as "parse failed" with its full text. It is not counted and leaves a gap in the balance chain, which can make
the next real payment look suspicious.

What is new:
- **Telegram:** one message per wallet type at most every 6 hours when this happens, with the reason.
- **Activity log → "parse failed":** a **Run again** button on each row, and **Run the parser again on all unread
  (30 days)** at the top. After a PayTrace update that teaches the reader the new layout, press it: each message goes
  through exactly the same path as a live SMS (sender check, balance chain, matching). The row then says what came of it:
  "Stored now", "Already stored", or "Still cannot be read".

Messages logged before 4 November 2026 did not keep the sender ID or the phone. Running them again stores them under
"Unknown phone" and trusts that the phone's own filter let them through (it only forwards the four wallet sender IDs).

## Leaked-password protection (2026-11-04, batch 4 of the audit; you switch it on)

Supabase can refuse a password that has appeared in a known data breach. It is included in your Pro plan and is the
one item of the audit that I cannot switch on from here. Steps, about one minute:

1. Open supabase.com, project **paytrace-payments**.
2. Left menu **Authentication**, then **Sign In / Providers** (on some versions: **Settings** under Authentication).
3. Open **Email** (the password provider) and find **Prevent the use of leaked passwords** (sometimes "Password
   security" or "Leaked password protection"). Switch it on and save.
4. Nothing else changes. If your current password is on a breach list you will be asked to choose a new one at your
   next sign-in; that is the feature working.

Also done in batch 4 without any step for you: the database functions only the server should call were closed to
browsers and to the public key; the gateway's timer route can no longer be hammered from outside (one run per two
seconds for strangers, our own calls unaffected); eight indexes were added so the transaction check and the busiest
pages stay fast as the tables grow.

## Which deposit number each website shows (2026-11-05)

Before this, a website's deposit number came from every number on every main phone, in turn, so you could not tell
which one a customer would see. Now you choose per website.

- **Numbers by site** (new page in the menu): every number on your main phones down the side, one column per website,
  a tick box in each square. Tick the numbers a website may show. Under the table, "What each website shows right now"
  spells it out per wallet type. A wallet type with no tick is marked in amber and still gets any main number, in turn,
  as before, so nothing stops working while you tick.
- When a website has ticked several numbers for the same wallet type, customers get them in turn: a number on an
  online phone first, then the one handed out longest ago.
- **Main phone or partner phone:** when you approve a new phone, the chooser now says "Main phone (your websites)" or
  "Partner phone · code". Only main phones' numbers appear on the Numbers by site page. Partner phones are unchanged:
  a partner's players reach that phone's numbers through the code the website sends with the deposit.
- The Websites page shows the same summary in section 4 of each site's card.

## Two wallets of the same kind on one phone (2026-11-05)

A phone can hold two bKash accounts on its two SIMs (the Redmi "rubel" has an agent bKash on SIM 1 and a personal bKash
on SIM 2). Both text from the same sender "bKash", and the message never says which account, so until now PayTrace put
them in one pile and compared one account's balance with the other's: almost every real payment on that phone was held
as "can't tell".

- From app build 1.0.148 on, every SMS carries **which SIM it arrived on**. PayTrace keeps one balance chain per phone,
  wallet type and SIM, so the two accounts never get mixed again. Nothing to set up: update the app on each phone from
  inside the app, as usual.
- The phone's card shows the last balance per SIM under a wallet type when there is more than one.
- The statement check compares the wallet's statement only with the payments of that wallet's own SIM (the SIM you saved
  for that number in the app).
- A held payment that came in on the OTHER SIM than the one the phone's wallet menu is set up on is not checked against
  that menu's balance or statement (it would be another account's); the Review page says so, and you decide.
- Phones still on an older build behave exactly as before. On the day you update, the first message from each account
  is compared with the old mixed pile once and may read "can't tell" one more time; after that each account is clean.

## Wallet ledger and B2B money (2026-11-05)

**Wallet ledger** (new page in the menu, and "Open ledger" on each wallet of a phone's card): every transaction of one
wallet in time order, like the wallet app's own history. Rows come from two places: the SMS PayTrace stored (exact time,
TrxID, balance after) and the wallet's own statement (date, kind and amount only). A statement line that matches an SMS
is shown once, marked "SMS + statement". A line the statement lists but no SMS came for is shown in amber, marked
"Statement only (no SMS)", with a "≈" time: it sits between its neighbours in the wallet's own list, which is the right
order even without a clock time. Pick a phone, a wallet and up to 31 days (the default is the last 3 days); CSV at the top.

- **Pull statement now** asks the phone for the wallet's statement (bKash and Nagad; Rocket has no menu flow yet). The
  phone must be awake and unlocked, as for every menu command.
- **Pull statements by itself**: on by default, twice a day (10:00 and 22:00 Bangladesh time), for every bKash and Nagad
  wallet on an approved phone with balance checks allowed. You can set 1 to 4 pulls a day or switch it off.
- Nothing is deleted automatically for now; the page shows at most 31 days at a time.

**B2B money** (each phone's card, "B2B money (distributor float)"): money the distributor puts into an agent wallet is
not yours. Type the B2B amount that is in the wallet right now as the **opening**; from then on PayTrace adds every B2B
in and takes off every B2B out by itself (from the SMS, or from the statement when no SMS comes, which is the case for
bKash B2B in). The card shows Balance, B2B float and **Your money** (balance minus float). Both jobs (the send-money job
and the cash-in job) now start from Your money, not from the balance.

- A **B2B OUT** on any wallet sends you a Telegram message at once and shows a red line on that wallet for 24 hours. A
  B2B in also sends a short message, because it moves the float.
- If the float ever looks wrong, set the opening again with today's B2B amount; the count restarts from that moment.

## The dashboard on your phone (2026-11-09)

**Any phone, no download:** open the dashboard and press **Install app** in the menu (or Settings, "The dashboard as an
app"). On Android in Chrome it installs at once. On an iPhone use **Safari**: Share button, then **Add to Home Screen**.
It gets the PayTrace icon, opens full screen, and is always the newest dashboard. Your login and two-step code are the same.

**Android app:** download it once from
`https://github.com/alexzanejk/paytrace/releases/latest/download/paytrace-dashboard.apk` (also a button on the Settings
card), allow your browser to install apps when Android asks, and open **PayTrace Dashboard**. It is the live dashboard in a
real app window, so it never needs updating for dashboard changes. If it shows an address bar at the top, the dashboard is
not yet serving its app link: open `https://paytrace.ashkawser54.workers.dev/.well-known/assetlinks.json` in a browser and
tell me what you see.

**iPhone app (App Store / TestFlight):** not built. It needs an Apple Developer account in your name ($99 a year). The
Add to Home Screen way above works on an iPhone today.

## Telegram payment screenshots (2026-11-20, step 2 of the plan)

People post their payment screenshots in your Telegram group. PayTrace can now read them: a bot receives every message
of the group, the OCR worker on your VPS reads the TrxID out of each photo, and the TrxID is looked for among the
transactions PayTrace holds that are **not paid out yet**. Found: the bot puts a **thumbs-up** on that post (so you see it
handled it) and ties the transaction to the person, named by their Telegram @username (a site login typed in the post
is never used as the name). Not found, already paid out, or unclear: nothing happens to the post, no reaction, no
reply. A screenshot never proves a payment by itself; a held transaction stays held. Nothing here pays anyone; paying is
still the Payout page's job.

**Connect it (once, about five minutes):**

1. Dashboard, **Pay out** section, **Telegram** tab, press **Connect the bot**. It uses the same bot that sends you the
   Telegram alerts (the token already set in Supabase), so there is nothing new to create. If the page says the token is
   not set, set `TELEGRAM_BOT_TOKEN` in Supabase first (Edge Functions, Secrets) and press Connect again.
2. In Telegram, add that bot to the group **as an administrator** (an ordinary member bot does not see every message).
3. Post any message in the group, go back to the dashboard page and pick the group under **The group the bot listens to**.
   From that moment every photo and text posted there is kept.
4. Text replies are OFF: the thumbs-up is the bot's only word. If you ever want text (for example "please type the TrxID"
   when a photo cannot be read), choose it under "Text replies in the group"; the lines are short Bangla with English after.
5. The OCR worker on your VPS: open the droplet's **Web Console**. First paste the LOOK-ONLY line, which changes
   nothing and only prints what is on the machine (tools, open ports, running services), so it can be checked before
   anything is installed next to the proxy that already runs there:
   `curl -fsSL https://raw.githubusercontent.com/alexzanejk/paytrace/main/ocr-worker/setup.sh | bash -s -- --check`.
   Then paste the install line
   `curl -fsSL https://raw.githubusercontent.com/alexzanejk/paytrace/main/ocr-worker/setup.sh | bash`. It installs what
   it needs from Ubuntu's own packages, asks you to type the Supabase **service** key once (hidden), and starts the
   worker as its own user with a memory cap. It never touches the proxy on that machine. Run the same line again to update.

**What the page shows:** every kept message with the person (name, @username and their permanent Telegram id), the
transaction it names, and a state: **Matched** (not paid out yet, thumbs-up sent), **Paid out** (already in a payout),
**Held** (held for review in PayTrace, follows by itself when released), **No match** (no TrxID of ours: pick the transaction by hand or ignore), **Look** (ambiguous),
**Duplicate** (same person again), **Conflict** (another person submitted that TrxID first: you decide). "Needs you" is
the default view; plain chat in the group (a text with nothing that looks like a TrxID) is left out of it and sits only
under "No match" and "All". At the bottom, **who is owed what**: matched transactions not yet in a payout, per person.

**Limits to keep in mind:** bKash's receipt font turns some digits into letters, which PayTrace corrects only when the
corrected TrxID fits exactly one transaction; a photo that cannot be read is answered with a request for the TrxID as
text; Rocket screenshots have not been tested yet; the worker needs the VPS to be up, and photos posted while it is down
are read when it comes back.

**Names on the Payout page.** Every matched post also puts a NAME on that transaction: the person's Telegram @username
(display names are not unique, usernames are; a person with no username shows their display name; whatever they typed
in the post is never used as the name). On the Payout page each transaction shows it as a small
"name · from Telegram" chip, so you see who a payment belongs to before you pay. Where the bot could not sort it, the
row shows **Set name**: tap it, type the login or name, Save. Tap a name to change or clear it; a name you type
yourself always wins over the bot's, and clearing goes back to the bot's name if there is one. The search box on the
Payout page also finds names. Names change nothing about money.

**Paying a whole person in one go (step 4, 2026-11-20).** On the Telegram page, **Who is owed what** has a **Pay out**
button beside each person. It opens a panel with all of that person's matched transactions ticked (untick any you do
not want in this send), the share you keep, the phone and wallet that sends it (PayTrace picks the agent wallet that
received most of them; change it if you like), USSD or the wallet's app, and the number to send to, typed twice (the
number you used for that person last time is shown as a reminder). Press **Queue this payout**, read the amber sentence,
confirm. The payout is QUEUED, not sent at once: a phone sends one payout at a time, so when you queue several people
they wait their turn and start one after another (the card **Payouts queued from here** shows the line, with "next on
this phone" and a **Cancel** on anything that has not started). Once a payout starts it shows on the Payout page like any
other, with the same wallet checks if it fails. The transactions of a queued payout are locked (the Payout page shows
"Queued for <name>" and will not let you tick them) so they can never go out twice. If the maker's rules refuse a plan
when its turn comes (for example you paid one of its transactions by hand meanwhile), it ends as **Failed, not sent**
with the reason, and nothing was sent. Held transactions are never in such a payout.

**The bot tells the person when their payout is paid (step 5, 2026-11-20).** When a payout tied to a Telegram person
becomes PAID (one you queued from the Telegram page, or one from the Payout page whose transactions carry that person's
name), the bot replies to the person's own post in the group: "✅ @user, পেমেন্ট পাঠানো হয়েছে: Tk 1,286 → 0171XXXX678
(TrxID …)" with the English line under it. The middle of the number is hidden; everyone in the group can read it. The
switch is on the Telegram page's bot card ("Tell the person in the group when their payout is paid"), on by default.
It is never sent for a payout that was paid twice, and never when the payout's transactions belong to two different
people. Each person in "Who is owed what" also has a **History** button: their posts, what matched, the replies, the
payouts queued and paid, with a CSV download.

**The notice goes to the person's private inbox first (2026-11-20).** Telegram lets a bot write to a person privately
only after that person has opened the bot and pressed **Start** (or sent it any message) once; a bot cannot start a
private chat on its own. So: a person who has done that gets a PRIVATE message when their payout is paid, with the
amount, the FULL number and the TrxID (nobody else sees it); everyone else gets the group reply as before, number
hidden. When Telegram refuses the private chat (the person blocked the bot, or never started it), the bot posts in the
group and remembers that until the person writes to the bot again. What you do: press **Copy the invitation** on the
Telegram page's bot card, paste it in the group and pin it. It asks people to open @boss12339_bot and press Start once.
The bot answers a person's first private message with what they will get there, and later private messages with
"post your TrxID in the group" (nothing posted privately is ever read as a claim). In "Who is owed what" each person
carries a small mark: **private inbox ✓**, **group only** (not opened the bot yet) or **blocked the bot**. The History
of a person says whether each notice went privately or in the group. A name you type on the Payout page's chip as
"@username" counts too: when it is a known Telegram username, a payout of those transactions tells that person. A name
typed without the @ (or a handle the bot has never seen) is only a label, and no notice goes out for it.

**A copy of every private notice comes to you (2026-11-20).** Nobody can read a bot's private chats, so the bot sends YOU
the same text it sent the person, at the same moment, in your own chat with the bot. Set it up once: on the Telegram
page's bot card press **Get a code** under "Copies of private notices to you", open @boss12339_bot in Telegram (a
private chat, not the group), and send the line shown, for example `/owner 482913`, within 10 minutes. The bot answers
"This chat is now the owner's", and from then on each private notice arrives in your chat as "📋 sent privately to
@person:" followed by the exact message, full number included. The switch on the card pauses the copies; **Stop**
unpairs. Group replies are not copied (you see them in the group). Only the person who sends the code gets the copies,
so never share a code.

**Private only (2026-11-20).** Payout notices now go ONLY to the person's private chat with the bot. A person who has
not opened the bot gets nothing, and the person's History on the Telegram page says "Notice not sent: the person has
not opened the bot". You still get the message in your own chat in every case: "📋 sent privately to @x" when it was
delivered, "⚠️ NOT sent to @x (they have not opened the bot yet)" when it was not, always with the full text, so you
can forward it by hand if you want. The old group reply is a switch on the bot card, "Also reply in the group when the
person has no private chat", off unless you turn it on. Keep the invitation pinned so people press Start.

**A thumbs-down and a warning on a stolen screenshot (2026-11-21).** When somebody posts a TrxID that another person
had already posted (a "conflict" on the Telegram page), the bot now puts a 👎 on the LATER post and replies under it,
naming who posted it first: "👎 TrxID 76CQOWIY আগেই @Oli44443 জমা দিয়েছেন। এটি আপনার লেনদেন না হলে এই পোস্টটি মুছে ফেলুন। /
This TrxID was already submitted by @Oli44443. If it is not your transaction, please delete this post." The same
person posting the same receipt twice gets nothing (that is a duplicate, not a conflict). If YOU decide the second
person was the real one, press **Ignore** on the first person's claim: the second post's 👎 becomes a 👍 and the bot
deletes its own warning under it, and the first post gets the 👎 with "This TrxID has been confirmed as @x's
transaction. Please delete this post." The switch on the bot card, "Warn the second person on a conflict", is on;
switch it off and conflicts are silent again. The bot never deletes anyone's post itself.

## A failed payout you already know about (2026-11-21)

When a payout or a commission payment fails on the phone, PayTrace keeps its transactions locked and first looks at the
wallet's own list (the bKash/Nagad app or the *247# / *167# statement), so money can never be paid twice. The payout then
reads **"Checking the wallet…"**. Two changes:

- **A wallet PayTrace cannot read goes to you at once.** A personal bKash/Nagad account and a Rocket wallet have no list
  the phone can read, so for those the check used to wait 15 minutes for an SMS and then ask you. Now such a payout turns
  **Unsure** within a minute, with the note "PayTrace cannot read this wallet: check it yourself, then say whether it was
  sent", and the two buttons are there.
- **You may decide while a check is still running.** Every "Checking the wallet…" payout now shows **It was sent** and
  **It was NOT sent** too (with the same confirmation as before). Your answer ends the check: "NOT sent" frees the
  transactions so you can pay them again, "sent" marks the payout paid (type the TrxID if you have it). If you do not
  answer, the check goes on exactly as before.

Only say "NOT sent" after you looked at the wallet: a wrong answer pays the money twice. If an SMS for that send arrives
later all the same, PayTrace marks the payout paid by itself, as before.

## Names missing on the Payout page, 21-22 Nov (fixed 2026-11-22)

From the morning of 21 Nov to the morning of 22 Nov a bot-matched post got its 👍 but the transaction on the Payout page
showed "Set name" instead of the person's @username (a change of 21 Nov had dropped one line by mistake). Migration 126
puts the line back and fills in every missing name of those two days at once; names you typed yourself are never changed.

## The bot answers a screenshot of a payment that never arrived (2026-11-22)

When someone posts a screenshot (or types a TrxID) that PayTrace cannot find anywhere, the bot now waits 20 minutes and then puts a 👎 on the post and replies under it: "ভাই, এই TrxID … এর কোনো পেমেন্ট আমাদের কাছে আসেনি। স্ক্রিনশটটা ডিলিট করে দিন, আর ভুল করেও এই স্ক্রিনশট পেমেন্টের জন্য প্রাইম ভাইয়ের ইনবক্সে দিবেন না।" You can switch it off, change the wait (5 to 180 minutes) and change the words on the Telegram page's bot card (keep `{trx}` in the text; it becomes the TrxID). Since 25 Nov the reply also names the person: their @username is put in front of your words, or wherever you write `{user}`, so the reply still says who it is for when the post it answers was already deleted (Telegram then shows no quote). Empty words = the default ones again.

It is careful on purpose. It replies only when the post has exactly one clean TrxID (bKash starting DK…, Nagad starting 76…), no SMS, wallet-app list or deposit order knows that TrxID, no real TrxID is within two misread letters of it, and the phones with that kind of wallet are online and have received an SMS in the last six hours. A TrxID that is one character too long (a 9-character "Nagad" or 11-character "bKash" one, which the wallets never issue) is answered too, unless dropping one character gives a real TrxID. Rocket screenshots, posts with two TrxIDs and posts whose "TrxID" has no digit get nothing. If the SMS arrives later, or you press "Pick transaction" on the post, the bot deletes its own reply and gives the 👍. On the claim row you see "✉ not received (sent …)" or "✉ taken back"; the person's History shows the same. The reply never credits or un-credits anything.

## The Payout page by person (2026-11-23)

The Payout page can now be ordered **By person**: the person with the most transactions in the period comes first with all of theirs together, then the next, down to people with one, and the transactions nobody is named on come last. The "All people" box lists everyone with their count ("@alice · 12", "No name · 7"); pick one to see only that person's transactions, and the tick box at the top then ticks exactly theirs, so paying one person is: pick them, tick all, pay out. "Newest first" is the old order and is remembered until you change it. With a person chosen or By person on, the page loads the whole period at once (up to 1,000 transactions; for more it asks you to shorten the period).

## A site's "cash-out charge" is not a payment to you (2026-11-26)

On 777bajii a player pays a cash-out charge before a withdrawal and types a TrxID for it. The site marks that charge
"Approved" the second it is typed, without checking anything, so a made-up code looks approved on the player's screen.
Only PayTrace knows whether the money came: if the code is in no SMS and in no wallet app list, nothing was paid. Admin
Hub (after its pull request 17 is merged) will refuse to approve such a withdrawal until PayTrace has the charge; a Super
Admin can still override with a reason. A quick check you can do yourself: the third letter of a bKash TrxID is the day
(24 Nov codes start with DKO, 25 Nov with DKP, and so on), so a code from another day on today's "payment" is not today's.

## A 777bajii cash-out charge now says Pending until the money arrives (2026-11-26)

When a player asks for a withdrawal on 777bajii and types the TrxID of the cash-out charge, the charge now shows
**Pending** on the player's page. It turns **Approved** by itself, usually within a minute or two, once PayTrace has seen
that payment with the right amount. A made-up code stays Pending, and Admin Hub will not let an operator approve the
withdrawal. If one ever shows "Approved" straight away again, the site's withdrawal code was changed in its own editor:
tell Claude, and it puts the one-line fix back.

Your 777bajii operator can no longer approve a cash-out charge, or a withdrawal whose charge PayTrace has not confirmed,
from the site's own admin page: the site now refuses and says to ask the admin. Your own admin login, which the Admin Hub
uses, works as before, and the operator can still reject anything and approve deposits.

A deposit a player types on 777bajii's own deposit form (under your agent number shown there) is now approved by itself,
usually within a minute or two, once PayTrace has received that TrxID with exactly that amount and no other request uses it.
Everything else stays Pending for you or your operator, as before.

A payment that PayTrace has already given to someone (posted on the Telegram group and matched, or put in a payout) is no
longer approved on 777bajii by itself, and neither is a payment that arrived more than an hour before the player's request:
both stay Pending for you, and Admin Hub shows the first one as "used twice". This is what happened with 76E99T7X (Tk 999):
it was paid out to a Telegram person and also used as a cash-out charge by a player.

Your 777bajii operator can no longer approve a deposit that a player typed on the site's own deposit form. Real ones are
approved by themselves within a minute or two once PayTrace has the money; anything PayTrace has not received stays
Pending for you (the admin login).

Your 777bajii operator can approve deposits and cash-out charges by hand again, but every such approval now shows
"Manually Trxid" in yellow: on the player's own card (Remarks line), and as a yellow badge on Admin → Transactions and
the user's transaction list. Approvals made by themselves because PayTrace has the money carry no mark. If the yellow
mark does not show on 777bajii, press Publish in Lovable for "Remix of Hello World Companion".

## A specific "not yours" transaction can be allowed for payout (2026-12-16)

A payment can show as **ignored, "not one of this phone's wallets"** when it arrived on a SIM that has no bKash/Nagad/Rocket
number saved for it in the phone's app. It stays ignored everywhere (not in your totals, commission or the ledger), but if
you know it really is yours, open it on the **Payout** page and tap **Allow for payout anyway** under its details. Type a
short note saying why, and it becomes eligible to be paid out from that page, exactly like any other received transaction.
This only works for this one reason — it can never be used to pay out a payment PayTrace is holding because it looks like a
fake SMS (a balance mismatch, for example). You can take the allowance back at any time with the button that replaces it.

## A screenshot posted before its SMS arrived (2026-12-16)
Before, if someone posted a screenshot in the Telegram group before the bKash/Nagad SMS reached PayTrace, the bot looked
at it once, found nothing, and never looked again: no 👍, no @username on the transaction, nothing on the Payout page.
Now, the moment the SMS arrives, the bot checks such posts again (posts of the last 3 days) and gives the 👍 and the name
as usual. The posts that were stuck this way in the last week were sorted out at once.


## The agent transaction list (2026-12-18)
PayTrace now reads your agent site's transaction list every minute. A bKash or Nagad Cash Out found there counts as
real: a payment held as "possibly fake" is released, and a deposit or a Telegram post whose SMS never came is paid
just like an SMS one. Nothing is ever paid twice. To switch it on:
1. On the agent site, open Settings → Transaction API, make a read-only key (longest expiry) and copy it.
   Revoke any key that was ever pasted into a chat.
2. In Supabase: project paytrace-payments → Edge Functions → Secrets → Add new secret. Name:
   `AGENT_TRANSACTION_API_KEY`, value: the key. Save. Never paste the key anywhere else.
3. Within a minute the dashboard's Settings page, card "Agent transaction list", should say "Working".
If a used entry is later marked reversed on the agent site, PayTrace undoes nothing: it tells you on Telegram and on
that card, and you check it yourself.

**Payments the phone filed as "not this phone's wallet" (2026-12-18).** If a phone receives SMS for one of your agent
wallets that is not saved in that phone's app, PayTrace used to ignore them. Now, when the agent transaction list shows the
same TrxID and amount paid into one of your agent wallets, PayTrace counts it as yours within a minute, puts it on the
phone that holds that wallet, and the Telegram post for it gets its thumbs-up and shows on Payout. Still worth fixing on the
phone itself: save the wallet in the app of the phone that receives its SMS, or move the SIM back.


## A deposit number with no phone (2026-12-19)

You can now show a number on a website even when no PayTrace phone holds it. Go to **Websites → Numbers by site**,
scroll to **Numbers with no phone**, choose the wallet (bKash, Nagad, Rocket, Upay) and the way customers pay
(Cash Out or Send Money), type the number and press **Add number**. It then appears in the table above with a yellow
"No phone" mark. Tick it for the websites that should show it.

- It shows **only** on the websites you tick it for. Adding it changes nothing until you tick it, and it never shows on
  a site that has not ticked it (even a site with no ticks at all).
- On a site that ticked it, it takes its turn with that site's other ticked numbers for the same wallet type.
- Because no phone reads its SMS, a deposit to it is credited only when the **agent transaction list** shows that this
  exact number received that TrxID and amount (so for now only bKash and Nagad agent numbers the list covers), or when
  you credit it yourself on **Review**. A Rocket or Upay number with no phone is credited only by hand.
- If one of your phones happens to receive that same payment's SMS, the deposit is held on Review rather than credited
  automatically, so you can look first.
- The switch next to each number turns it off everywhere. A number already on one of your phones cannot be added here:
  use that phone's number instead.

## One screenshot, several TrxIDs, and who gets a transaction (2026-12-20)
When a screenshot shows two or more TrxIDs (a site's history page, for example), the bot now checks every one of them:
each TrxID it recognises gets its own row on the Telegram page ("TrxID 2 of the same post"), and the post gets one
reaction: 👍 if any of them matched.

If two people post the same TrxID, the person who posted it FIRST gets it, even when the bot read the first post later.
That only happens while the transaction has not been paid out or queued for payout. Once it has, it stays with the person
it was paid to, and the first poster's row shows "Posted first" so you can settle it between them yourself. Nothing is
ever paid twice: one transaction can belong to only one person, and the database refuses a second one.

## A screenshot the bot reads slightly wrong (2026-12-20)
When bKash sends no SMS for a payment, PayTrace finds it in your agent transaction list. Now that also works when the
bot misreads up to two letters of the screenshot, as long as the payment happened within 6 hours before the post and
only one listed payment fits. The bot also no longer replies "payment not received" about money your agent list shows.

### Paying commission from a Rocket wallet (2026-12-24)
Paying a partner's commission from a Rocket agent wallet used to stop with an error about "commission_pays_provider_check". That is fixed: Rocket (and Upay) wallets can now send commission like bKash and Nagad. Just press Pay again.

### Why the bot sometimes answers a fake TrxID later (2026-12-25)
The bot now says "payment not received" only after every agent wallet that is in use has shown a newer transaction than the post, by SMS or on your agent transaction list. Before this, a real payment into rubel's bKash wallet that came with no SMS, and reached the agent list late, got a wrong "not received" reply. The price: a real fake is now answered later, sometimes hours later, while one wallet is quiet or behind. Posts older than a day are never answered.

### The agent transaction list now decides (2026-12-26)
Your agent transaction list is now the main record of what money really came in; the SMS only comes second. A payment still counts the moment its SMS arrives, because the list is sometimes hours late. When the list arrives, it corrects the SMS:
- A real customer Cash Out that the SMS read as something else (Send Money, or "not this phone's wallet") becomes a counted Cash Out.
- A "received" SMS that the list shows only as money going OUT of your agent wallet (your own cash-in, a B2B, a commission line) is set aside and no longer counted. It shows as "own transfer".
- A Cash Out SMS on one of your agent wallets that the list never shows, even after the list has caught up past it, is held on Review as "not in the agent list", because it is likely a fake SMS. If the list shows it later, it is released by itself.

Anything that already paid a website order or went into a payout is never undone; it is only reported. bKash and Nagad only: Rocket and Upay are not in the list.

### Payout search by @username fixed (2026-12-26)
Typing a person's @username in the Payout search now shows every one of their transactions in the dates you chose. Before, a busy person's search could leave some out (for example 6 of @Tumiamare's 10 on one day), while "By person" showed them all.

### Nagad "Cash In Received" no longer shows on the Payout page (2026-12-26)
When an agent cashes money in to a personal Nagad account, Nagad sends "Cash In Received". PayTrace used to read that as a customer's Send Money, so it showed on the Payout page (never payable, because it was marked ignored). It is now read as a cash-in, the old ones were corrected, and the Payout page no longer lists ignored transactions at all, except a cash-out filed as "not this phone's wallet", which you can still allow by hand. Three old ones from 1 November that had been counted as money received now wait on Review: look at them and press Ignore if they were your own transfers.

### Dialing straight to the SIM (2026-12-26)
From the next app build, every wallet menu task (balance check, statement, Cash In, Send Money) first places the code straight to the chosen SIM, with no dialer screen and no "Choose SIM" question. If the wallet's menu does not appear within about 9 seconds, PayTrace hangs up and uses the dialer, as before. Nothing has been typed at that point, so this is safe even for a payout. After two misses in a row the phone stops trying it; the phone's Settings shows which way it uses and has a button to try again. Test it first with one balance check on the Vivo, then open "How the phone did it" on the dashboard and look for "direct call placed".

### USDT BEP20: "the blockchain server refused the request" (2026-12-27)
BNB Smart Chain now makes a new block about every half second. When no USDT order was open, PayTrace checked the chain only every 10 minutes and read just a few minutes of it each time, so it slowly fell behind. After weeks it was so far behind that the free blockchain servers refused to answer, and that refusal is the red line you saw. Now each check keeps reading until it reaches the newest block, asks a second time before it reports a problem, and can use two more free servers. Nothing is ever skipped: a check that fails starts again from the same place. If the red line comes back and stays for more than a few minutes, tell Claude.

### Screenshots of 27 December not on Payout (2026-12-28)
From 3:20 PM on 27 December the agent transaction list could not be saved: one page of it listed the same transaction twice, and
PayTrace refused that whole page every minute, so nothing new arrived from the list for any wallet. The same evening rubel's phone
received no bKash SMS for 01704241450. So the real screenshots of that evening had nothing to match. The fix keeps only the newest
copy of a transaction that appears twice; once it is live, the missed transactions arrive within minutes and the bot matches the
waiting screenshots by itself (thumbs-up, name, Payout). Still check rubel's phone: it is offline, and its bKash messages did not
arrive on it.

### The agent list counts a payment even when no phone holds the number (2026-12-29)
A payment that the agent transaction list shows as a Cash Out into one of your agent numbers now counts, even if no approved
phone holds that number and the SMS landed on a phone where that wallet is not set up. It shows on Transactions and Payout as
"Unknown phone", and a screenshot posted for it gets the bot's 👍 and the person's name. Phones are still useful: their SMS
is the backup when the list is late, and partners see their commission in the app. Rocket and Upay are not in the list, so
for those the phone's SMS is still the only source.

### The agent number on the Payout page (2026-12-30)
Every transaction on the Payout page now shows the agent number the money arrived at ("to 01704241450"), and the filter
"All agent numbers" shows only one number's transactions. The number comes from the agent transaction list; when the list
does not have the payment (Rocket, Upay), it comes from the wallet set up in the phone app that received the SMS, so keep
each phone's wallet numbers right in the app. "Agent number not known" lists the few PayTrace could not place.

## "withdraw success" posts in the Telegram group (2027-01-01)

When someone in the group posts a site's withdrawal screenshot (it shows "Ref: WD-…") and writes "withdraw success"
(or "successful", or "সফল") with it, the bot asks Admin Hub to approve that withdrawal on the site. Admin Hub approves it
only if it is still Pending, exactly as if you pressed Approve. When it is done (or was already approved), the post gets a 👍.

- A screenshot posted with no words, or with other words, does nothing.
- Anyone in the group can do this. A post with a made-up cash-out charge still gets its withdrawal approved.
- Nothing else changes: deposits, the 👍 for payments, Payout and the charge checks work as before.
