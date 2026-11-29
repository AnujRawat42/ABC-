<div align="center">

# 🚂 TREN

### The link-exchange desk for link-building agencies

**Your Gmail inboxes, your partner websites, your deals and your profit, all in one place.**

![Next.js](https://img.shields.io/badge/Next.js-16-black?logo=next.js)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-4169E1?logo=postgresql&logoColor=white)
![Gmail](https://img.shields.io/badge/Gmail-API-EA4335?logo=gmail&logoColor=white)
![AI never sends](https://img.shields.io/badge/AI-never%20sends%20email-D32F2F)

<img src="docs/screenshots/desk.jpg" alt="The Tren Desk" width="900">

<sub>Real screenshots from a live Tren account. Emails, websites and message text are blurred for privacy.</sub>

</div>

---

## 🤔 What is Tren, in one minute?

A link-building agency helps **clients** get links to their website from **other websites**.
To do that, the team sends and answers **hundreds of emails a day** with website owners ("partners").

That gets messy fast:

- 📬 Emails are spread across many Gmail accounts.
- 🤯 Nobody remembers who said yes, who wants money and who wants a link back.
- 💸 It's hard to see how much money each link actually made.
- 🔗 Links that were live last month quietly disappear.

**Tren fixes this.** It sits on top of your real Gmail inboxes, reads and sorts the conversations, helps you write replies, tracks every deal from start to finish, and checks every live link every hour.

> 💡 **Tren is not a new email app.** Gmail stays where your email lives. Tren is a smart layer on top of it.

---

## 🗺️ The big picture

```mermaid
flowchart LR
    G["📬 Your Gmail inboxes"] -->|"Tren copies only<br/>partner emails"| T["🚂 Tren"]
    T --> S["🏷️ Sorts every email<br/>(AI reads it)"]
    S --> R["✍️ Suggests a reply<br/>(AI drafts it)"]
    R --> H["🧑 A person checks<br/>and clicks Send"]
    H -->|"sent from your<br/>real Gmail"| G
    T --> D["💰 Tracks deals,<br/>favours and profit"]
    T --> L["🔗 Checks live links<br/>every hour"]

    style H fill:#D32F2F,color:#fff,stroke:#D32F2F
    style T fill:#111,color:#fff,stroke:#111
```

---

## 🔤 The ABC idea (the heart of Tren)

Every deal in Tren has three kinds of players. We call it **ABC**:

| Letter | Who | What they want |
|:---:|---|---|
| 🅰️ | **The client** | Pays us to get a link on a good website. |
| 🅱️ | **The partner website** | Will place the client's link, but usually wants something back. |
| 🅲 | **The website that "pays" B** | One of our sites gives B what it wants: a link back, or a paid post. |

### A simple example

> A shoe shop (**A**) pays us **$180** for one link.
> A fashion blog (**B**) will add the shoe shop's link, **if** it gets a link back on a lifestyle site.
> A lifestyle site (**C**) sells posts for **$60**.
>
> So we pay C $60 → C links to B → B links to A. **We keep $120.** 🎉

```mermaid
flowchart LR
    C["🅲 Lifestyle site<br/>we pay it $60"] -->|"1️⃣ links to"| B["🅱️ Fashion blog"]
    B -->|"2️⃣ links to"| A["🅰️ Shoe shop<br/>pays us $180"]
    A --> P["💰 We keep $120"]

    style A fill:#D32F2F,color:#fff,stroke:#D32F2F
    style P fill:#2E7D32,color:#fff,stroke:#2E7D32
```

Sometimes B doesn't want a paid site, it wants one of our *other* partner sites. Then that site also wants something, and so on. This makes a **chain**: `A ← B ← X ← C`. Tren draws the whole chain for you so you never get lost.

> 🔒 **Safe order, always.** Links go live one step at a time, starting from the end of the chain. Nobody is asked to place a link before their own link is live.

---

## 🚶 How you use Tren, step by step

### Step 1 · Connect your Gmail inboxes 📬

Sign in with your company Google account and connect the Gmail accounts your team uses for outreach. Tren asks: *"Analyse this inbox?"* Say yes and it reads only emails about **partnerships, link exchanges, backlinks and collaborations**. Everything else is ignored.

<img src="docs/screenshots/inboxes.jpg" alt="Connected inboxes" width="850">

---

### Step 2 · Tren sorts every conversation for you 🏷️

An AI called **Jev** reads each conversation and puts it in the right box:
*confirmed partner*, *asks what we offer*, *price negotiation*, *declined*, *out of office*, and more.

The **Desk** is your home screen. One look tells you:

```mermaid
flowchart LR
    D["🖥️ Desk"] --> N["🔴 101 people<br/>are waiting for a reply"]
    D --> T["📋 23 tasks<br/>need a person"]
    D --> L["🔗 103 links live<br/>12 have gone down"]
    D --> B["📦 Every conversation<br/>in a labelled box"]
```

<img src="docs/screenshots/desk.jpg" alt="The Desk" width="850">

> 👆 Every number is clickable. Click **"Confirmed partner 386"** and you see those 386 conversations.

---

### Step 3 · Reply faster, with AI help ✍️

The **Inbox** shows every conversation where a partner is waiting on you.
Click **Draft** and an AI (Claude) writes a reply in your team's own style.
**You read it, change what you want, and press Send.** It goes out from your real Gmail, in the same email thread.

<img src="docs/screenshots/inbox.jpg" alt="Inbox, needs reply" width="850">

```mermaid
sequenceDiagram
    participant P as 🌐 Partner
    participant G as 📬 Gmail
    participant T as 🚂 Tren
    participant Y as 🧑 You
    P->>G: Sends an email
    G->>T: Tren picks it up
    T->>T: Jev sorts it ("asks what we offer")
    T->>Y: "This one needs a reply"
    Y->>T: Clicks "Draft"
    T->>Y: AI writes a draft
    Y->>Y: Reads and edits it ✏️
    Y->>G: Clicks Send ✅
    G->>P: Email arrives from your real inbox
```

---

### Step 4 · Start a campaign for a client 🎯

When a client orders links, create a **campaign**: the client's name, their website, and the partner sites they picked.
Need just one link? Use **Single ABC**.

<img src="docs/screenshots/campaigns.jpg" alt="Campaigns" width="850">

---

### Step 5 · Build the chain on a visual canvas 🧩

Each link gets its own **canvas**, like a map. You start with the client (**A**) and the partner (**B**), then pick which sites to offer B:

- 💳 **Paid insertion sites**: sites that sell a post, with their price.
- 🤝 **Inventory sites**: our partner sites that trade links instead of money.

Click any website on the map and its email thread opens on the right, ready to read and reply.

<img src="docs/screenshots/canvas.jpg" alt="ABC chain canvas" width="850">

```mermaid
flowchart LR
    A["🅰️ Client"] --> B["🅱️ Partner B"]
    B --> P["💳 Paid insertion sites<br/>(pick → pay → live)"]
    B --> I["🤝 Inventory sites<br/>(pick → becomes next step)"]
    I --> X["Next partner"]
    X --> P2["💳 Paid sites"]
    X --> I2["🤝 Inventory sites"]
```

The top of the page always shows **who we're waiting on**, **what the client pays**, and **the profit**.

---

### Step 6 · Every live link is checked, every hour 🔗

Once a link is live, Tren visits the page every hour and checks the link is still there and still counts for Google. If a link disappears, you get a red alert and a task, so you can ask the partner to put it back.

<img src="docs/screenshots/live-links.jpg" alt="Live links" width="850">

---

### Step 7 · One to-do list for the whole team 📋

Anything that needs a human ends up in **Tasks**: a lost link, a follow-up that's due, a favour to confirm.
Anyone can **Claim** a task, so two people never work on the same thing.

<img src="docs/screenshots/tasks.jpg" alt="Tasks" width="850">

---

### Step 8 · All your partner sites in one list 🌐

The **Inventory** is your list of partner websites: quality score (DR), traffic, region, topics, whether they sell posts and for how much. Tren adds new partners on its own when it finds them in your inbox. Upload your spreadsheet to fill in the numbers.

<img src="docs/screenshots/inventory.jpg" alt="Inventory" width="850">

---

## 🤖 Who does what?

| | Job | Can it send email? |
|---|---|:---:|
| 🏷️ **Jev** (AI) | Reads emails and sorts them into boxes. Picks the partner's website from a list. | ❌ Never |
| ✍️ **Claude Haiku** (AI) | Writes a draft reply, only when you click "Draft". | ❌ Never |
| ⚙️ **Tren** (code) | Syncs Gmail, tracks deals, money and favours, checks links, raises tasks. | ❌ Never |
| 🧑 **You** | Read, edit, approve and **send**. | ✅ Only you |

> ### 🛑 The golden rule: AI never sends email.
> Every email that leaves Tren was read and approved by a real person on your team.

---

## 🤝 Favours: who owes whom?

Not every deal is paid with money. Sometimes a partner places our link for free, and now **we owe them**. Sometimes it's the other way round.

Tren keeps a **favour ledger**, like a notebook that can only be added to, never erased:

- ➕ **+1** → the partner owes us a favour.
- ➖ **−1** → we used a favour, or now we owe them.

The total tells you at a glance who owes whom. Nothing is written to it without a person clicking **Accept**.

---

## 📖 Mini dictionary

| Word | Meaning |
|---|---|
| **Backlink** | A link from another website to yours. Helps you show up higher on Google. |
| **Partner** | Another website owner we work with. |
| **Inventory** | The list of all our partner websites. |
| **Campaign** | A client's order for one or more links. |
| **Placement** | One link we're trying to get live for a client. |
| **Chain** | The path of websites that leads to one link going live (A ← B ← C). |
| **Paid insertion** | A website that sells a link in a post for a fee. |
| **DR** | "Domain Rating", a 0–100 score of how strong a website is. |
| **Live link** | A link that's published and working. |
| **Favour** | A free link given now, to be returned later. |

---

## 🔐 Safe by design

- 🏢 **Each agency's data is locked away from every other agency**, right inside the database, not just in the app.
- 🔑 Gmail access keys are stored **encrypted**.
- 📒 Money and favour records **can't be edited or deleted**, only added to, so history never changes.
- 📬 **Gmail is the source of truth.** Whatever you do in Gmail shows up in Tren too.
- 🙋 Sign-in is with **Google Workspace** company accounts only.

---

<details>
<summary><b>🛠️ For developers: run Tren on your computer</b></summary>

<br>

**You need:** Node.js 20+, Docker, a Google Cloud OAuth client (Gmail API on), and API keys for Jev and Anthropic in `.env`.

```bash
npm install
```

```bash
npm run db:up
```

```bash
set -a; source .env; set +a; npx drizzle-kit migrate
```

```bash
npm run dev
```

Open <http://localhost:3000>. While `npm run dev` runs, background jobs (Gmail sync, inbox analysis, drafts, sending, reminders, link checks) run on a timer by themselves.

```bash
npm test
```

```bash
npm run typecheck
```

**Built with:** Next.js (App Router, server actions) · TypeScript · PostgreSQL + Drizzle ORM with row-level security · Gmail API + Pub/Sub · Jev for classification · Claude Haiku for drafts · React Flow for the chain canvas · Playwright for link checks.

The full product and technical spec is in [`SPEC.md`](SPEC.md).

</details>

<div align="center">
<br>

**🚂 Tren** · more partners, more links, less chaos.

</div>
