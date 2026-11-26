# Pages & Purse: setup guide (₹0, about 20 minutes, done once)

> 👀 **Want to look around first?** Once the app is online (Part 4), open your link with `?demo` at the end, or tap **"Try it with sample data first"** on the sign-in screen. You get 10 months of sample reading, money and savings data. Nothing you do there is saved anywhere, and your real data is never touched. Tap **Exit** in the gold bar to leave.

Everything is done in a web browser. A laptop is easiest, but a phone works too.
You need two free accounts: your **Google account** and a **GitHub** account (to host the app).

---

## Part 1: Firebase (your database and login)

1. Go to **console.firebase.google.com** and sign in with your Gmail.
2. Click **Create a project**. Name it, for example, `pages-and-purse`. You can turn off Google Analytics, then click **Create**.
3. **Turn on Google login:** in the left menu go to **Build → Authentication → Get started → Google**. Turn on **Enable**, choose your email as the support email, and click **Save**.
4. **Create the database:** go to **Build → Firestore Database → Create database**.
   - Pick the **Standard** edition if asked.
   - Location: **asia-south1 (Mumbai)**.
   - Start in **production mode**.
5. **Lock it to your email:** in Firestore, open the **Rules** tab. Delete everything there, paste in the contents of `firestore.rules`, and change `YOUR_EMAIL@gmail.com` to your Gmail in **both** places. Leave the long secret as it is (it matches `config.js`). Click **Publish**.
6. **Get your config:** click the ⚙️ next to "Project overview" → **Project settings**. Under "Your apps", click the **</>** (Web) icon, name it `pages-and-purse`, and click **Register app**. You'll see a block like `const firebaseConfig = { apiKey: "...", ... }`. Keep this tab open.

## Part 2: Turn on Google Drive backups

7. Go to **console.cloud.google.com**. At the top, select the same project (`pages-and-purse`).
8. Search for **"Google Drive API"**, open it and click **Enable**.

## Part 3: Put in your details

9. Open `config.js` in any text editor (Notepad, TextEdit, or GitHub's editor in Part 4):
   - Set `ALLOWED_EMAIL` to your Gmail.
   - Replace the `firebaseConfig` block with the one from step 6.

## Part 4: Put the app online (GitHub Pages, free)

10. Sign up at **github.com** and create a **New repository** named `pages-and-purse`, set to **Public**. *(Public only means the app's code is visible. Your data lives in Firebase, which is locked to your email.)*
11. Click **"uploading an existing file"** and upload **all the files**. Then click **Commit changes**.
12. Go to **Settings → Pages**. Under "Branch", choose **main** and **/(root)**, then click **Save**. After about a minute your link appears: `https://YOUR-GITHUB-NAME.github.io/pages-and-purse/`
13. **Allow that link to sign in:** in Firebase go to **Authentication → Settings → Authorized domains → Add domain** and add `YOUR-GITHUB-NAME.github.io`.

## Part 5: Install it on your iPhone

14. Open your link in **Safari** → tap **Share** → **Add to Home Screen** → **Add**.
15. Open Pages & Purse from your home screen, tap **Sign in with Google** and choose your Gmail.
    - If Google shows "Google hasn't verified this app", tap **Advanced → Go to pages-and-purse**. It's your own app.
    - Allow it to **see and edit only the Drive files it creates**. This is what lets it back up.
16. Go to **Settings** in the app and set your daily page goal, budget and average book price.

**On Android:** open the same link in **Chrome** → ⋮ menu → **Add to Home screen / Install app**, then sign in. All your data will be there.

---

## How backup works
- Backups go to a folder named **Pages & Purse Backup** in your Google Drive. There's one `latest` file plus one file per month, so you keep history.
- A backup runs right after you sign in. After that, when a day has passed, a **"Back up"** banner appears on the Today screen and saving takes one tap. Apple doesn't let web apps run in the background, so this tap replaces a hidden schedule.
- **Settings → Restore from Google Drive** brings everything back, for example after starting a new Firebase project.
- **Settings → Download** gives you your data as JSON, or your expenses as CSV (which opens in Excel or Google Sheets).

## Updating the app later
Upload the changed file to the same GitHub repository. The app picks up the new version the next time you open it while online.

---

## Quick add cheat sheet (Today screen)
| Type this | What it saves |
|---|---|
| `250 lunch` | ₹250 expense, Food, your usual payment method |
| `1.2k shoes card regret` | ₹1,200, Shopping, paid by card, marked 😩 |
| `60 auto cash yesterday` | ₹60, Transport, cash, dated yesterday |
| `read 25 pages in 30 min` | +25 pages to the book you're reading, 30 minutes |
| `page 180` | Sets your current book to page 180 |
| `salary 65000` · `+2000 freelance` | Income |
| `q: the line you loved p. 42` | Quote from your current book, page 42 |
| `j: today was calm and good` | Today's one-line journal |

The app shows a preview of what it understood before you tap **Add**.

---

## 📩 SMS auto-capture (iPhone, optional, about 5 minutes)
Your iPhone's built-in **Shortcuts** app sends each bank SMS (debited / spent / sent) to your app. Next time you open Pages & Purse, it shows each one: **₹26 to Chaipoint. Where did you spend it?** You type a few words and tap Save. You can also mark it **Not an expense** (for example, a transfer to your own account) or choose **Later**.

- The step-by-step setup is inside the app: **Settings → SMS auto-capture → How to set it up on iPhone**. The URL and secret are there with **Copy** buttons.
- Tap **Send a test SMS** afterwards to check it works.
- **Privacy:** the Shortcut can only *drop* messages in. Only your Gmail can read them, and each SMS is deleted once you've handled it. Account numbers are hidden on screen.
- **Android** can't pass SMS to a web app without installing another app, so on Android you add online spends by hand or with quick add.

## 📚 Book covers
- Type the title (and author or publisher if you like), then tap **Find cover and details online**. Pick the right edition and it fills in the cover, publisher and pages.
- If none match, tap **Use my own photo** to take a picture of your copy. It's shrunk and saved with the book, so you don't need any paid storage.
- Tap any book (shelf, reading now, wishlist) to open its page with your **review, daily notes, quotes and reading stats**.

---

## 🏦 Savings, bank and cash
- **Money → Savings → Set up savings:** enter your bank balance and the cash in your wallet, once.
- **Total balance = Bank (online) + Cash wallet.** Every expense asks **Paid from: 🏦 Bank or 💵 Cash**, and only that balance goes down.
  - Quick add: `250 lunch` comes from the bank (your usual method); `80 auto cash` comes from the cash wallet.
- **Salary and income** go to the bank (or cash, if you pick it).
- **ATM withdrawals** move money from the bank to the cash wallet. They're *not* spending, because you log the cash spends separately.
- **Your savings = your bank balance.** On the 1st of each month the app closes last month into the **monthly savings log** (opening → closing, income, online/cash spending, saved) and asks you to **split what you saved into goals** (✈️ Travelling, 📚 Books purchase, or your own). Whatever you don't split stays as free savings.
- **Spending from a goal:** when adding an expense, pick "Paid from a savings goal". The 📚 Books purchase goal is your Book Fund, and the wishlist shows when it can cover a book.
- **Keeping it accurate:**
  - Bank SMS with "Avl bal" are checked automatically. If the numbers differ, the app asks what the difference was (forgotten expense, bank fee, interest, refund, or something else with a reason).
  - **Match my bank** does the same check by hand.
  - **Count my cash** checks the wallet (the app asks about once a week).
  - If you log an online spend yourself and its bank SMS arrives later, the app asks "Is this the same one?" so nothing is counted twice.
- **Tip:** in the SMS setup, also add the automation for **credited**, so salary and refunds are seen too. Otherwise every balance check will show a difference.

## 💡 Cost per page
Add the price you paid for a book (in its details). Its page then shows **cost per page** and **cost per hour of reading**, and **Insights → Best value reads** ranks your finished books.
