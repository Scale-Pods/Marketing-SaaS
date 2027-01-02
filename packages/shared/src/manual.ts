// The in-app manual. Every line describes what the screens do today: it was written from the screens themselves, so
// when a screen changes, its entry here changes with it. A button named in “curly quotes” must exist in the app —
// tests/manual.test.ts checks that, and that every menu item has an entry.

export interface ScreenAccess {
  /** The access switch on Team & access that controls the screen. */
  feature?: string;
  /** Screens that serve several features: one of them is enough. */
  anyOf?: readonly string[];
  /** Only the owner and admins. */
  managerOnly?: boolean;
}

/** One rule for the menu and the manual, keyed by the menu's item keys. */
export const SCREEN_ACCESS: Readonly<Record<string, ScreenAccess>> = {
  dashboard: {},
  business: { feature: "brand" },
  intelligence: { feature: "intelligence" },
  trends: { feature: "trends" },
  trend_alerts: { feature: "trend_alerts" },
  strategy: { feature: "strategy" },
  create: { anyOf: ["studio", "carousel_studio", "video_studio"] },
  studio: { feature: "studio" },
  carousel_studio: { feature: "carousel_studio" },
  video_studio: { feature: "video_studio" },
  review: { feature: "review" },
  calendar: { feature: "calendar" },
  publishing: { feature: "publishing" },
  blog: { feature: "blog" },
  ask: {},
  projects: { feature: "board" },
  board: { feature: "board" },
  workload: { feature: "board" },
  files: { feature: "board" },
  "task-rules": { feature: "board" },
  analytics: { feature: "analytics" },
  leads: { feature: "leads" },
  automations: { feature: "leads" },
  settings: {},
  ai_apps: {},
  channels: { managerOnly: true },
  team: { managerOnly: true },
  platform: { managerOnly: true },
  manual: {},
};

export type ScreenFeatures = readonly { feature: string; level: string }[];

export function canOpenScreen(screen: string, role: string, features: ScreenFeatures): boolean {
  const access = SCREEN_ACCESS[screen] ?? {};
  if (access.managerOnly) return role === "owner" || role === "admin";
  const wanted = access.anyOf ?? (access.feature ? [access.feature] : []);
  return wanted.length === 0 || wanted.some((w) => features.find((f) => f.feature === w)?.level !== "none");
}

export interface ManualEntry {
  /** The menu key of the screen, or "signing_in". */
  id: string;
  label: string;
  href: string;
  what: string;
  steps: string[];
  tip?: string;
}

export interface ManualGroup {
  section: string;
  blurb: string;
  entries: ManualEntry[];
}

export const MANUAL_GROUPS: readonly ManualGroup[] = [
  {
    section: "Overview",
    blurb: "Where things stand today.",
    entries: [
      {
        id: "dashboard",
        label: "Dashboard",
        href: "/dashboard",
        what: "The one thing to do next, what is going out this week, and which accounts are connected.",
        steps: [
          "Start with “Your next step”: it always names one thing to do and takes you there. The row under it shows how far you are, from Business to Results.",
          "The same row is at the top of every screen of the journey, with what comes next.",
          "Read the numbers: “Approved & ready”, “Published this month”, “Total engagement” and “Pending review”.",
          "“This week” shows what is due to go out, and “Recent activity” what happened lately.",
          "Use “Create Post” or “Generate Strategy” to get straight to work.",
        ],
        tip: "Until your first post is scheduled, parts of this screen show sample data and are labelled that way.",
      },
    ],
  },
  {
    section: "Research",
    blurb: "Teach the system about the business, then find what to talk about.",
    entries: [
      {
        id: "business",
        label: "Business",
        href: "/clients",
        what: "The brand knowledge every other screen writes from. A workspace can hold more than one brand.",
        steps: [
          "Press “Read my website” to have most answers suggested from it (about 1 credit). Tick the ones to use; nothing you wrote is replaced unless you tick it.",
          "Check “The basics”, then press “Save business profile”. “Profile strength” shows which answer would help most next.",
          "Open “Competitors” and use “Add competitor” for the companies you compete with. Guidelines and product pictures go under “Contact, files and notes”, with “Upload asset”.",
          "On “Logo & Visual Kit” add your logos and colours, then press “Save Brand Kit”.",
          "On “Voice & Tone” set tone words, banned phrases, calls to action and hashtags, then press “Save Voice & Guardrails”.",
          "Under “Approved facts” on the same tab, list the numbers and claims the AI may quote, with “Add fact”.",
          "For another brand use “Add Brand”. Switch brands at the top of the menu.",
        ],
        tip: "Vague answers here produce vague content everywhere else. Saving does not start a report by itself: that is the next screen.",
      },
      {
        id: "intelligence",
        label: "Intelligence",
        href: "/intelligence",
        what: "A research report on your website, social pages, competitors, search and audience, with a summary and next steps.",
        steps: [
          "Save the business profile first, including your website and social links.",
          "Choose which AI writes it: Fast, Claude, Gemini or OpenAI. The price of each is shown, with the most it can cost.",
          "Press “Generate report”. You pay the exact cost, and nothing if it fails.",
          "Read it section by section. “Regenerate report” makes a fresh one after your profile changes.",
          "“Go to Trends” takes the report's search topics to the next step.",
        ],
        tip: "Anyone who can open the screen can read a report. Running one needs Edit access on Strategy.",
      },
      {
        id: "trends",
        label: "Trends",
        href: "/trends",
        what: "What people are talking about now, ranked by how relevant it is to your business.",
        steps: [
          "Press “Run manual scan”, choose where to look and what to search for, then “Start scan”. The window shows the cost.",
          "Scans run only when you start them.",
          "Look at the “Latest scan” or a longer period. Each card links to its source so you can check it.",
          "Tick the trends worth using, or press “Pick the strongest”, then “Generate Strategy”.",
          "Or press “Create Post” on a single trend: Create opens with it filled in, and you get three ideas for a post about it.",
        ],
        tip: "The search topics come from your Intelligence report, so make that first.",
      },
      {
        id: "trend_alerts",
        label: "Trend Alerts",
        href: "/trend-alerts",
        what: "Watch a topic, brand or competitor, and be told only when something matters.",
        steps: [
          "Press “New watch item”. Name it, and under “What counts, and what does not” describe it in plain words: the AI judges every story against that.",
          "Add keywords, pick the sources, choose “How often” to check and set the “Monthly budget (credits)”, then press “Create watch item”.",
          "Open the watch item. “Feed” groups the same story from different outlets; “Filtered out” shows what was dropped and why.",
          "Under “Alert rules” press “Add rule” to choose who is told, how (in the app and email, Slack or a webhook) and how soon.",
          "“Run now” checks at once; “Pause” stops the checks and keeps the history. “Check history” shows what each check cost.",
        ],
        tip: "A new watch item has no alert rule. Without one, stories appear in the feed but nobody is notified.",
      },
    ],
  },
  {
    section: "Plan & create",
    blurb: "Decide what to post, then make it.",
    entries: [
      {
        id: "strategy",
        label: "Strategy",
        href: "/strategy",
        what: "The plan: what to post, where and when, built from your profile, your report and the trends you pick.",
        steps: [
          "Press “Generate strategy”, pick trends if you want them, choose the scope, the main goal (with your own number, or let the AI suggest one), platform, content type and which AI writes it, then “Generate”. You pay the exact cost, and nothing if it fails.",
          "“Overview” shows the plan in pictures: the goal and target, the posts, a timeline, and how the posts divide over your pillars, buyer stages, platforms and formats. The counts come from the posts themselves.",
          "“What it learned” names the past posts that did better or worse than usual, and what this plan does because of them. It needs five posts with results.",
          "“Details” has the thinking behind it, part by part. “Document” is the whole plan as text to copy or download. “Regenerate” redoes one section without touching the rest, and posts someone has started are always kept.",
          "Press “Approve” on the strategy you want to work from.",
          "“Make the posts” makes every post nobody has started, with one click: pictures, carousels and short videos of moving slides. You see the price first and can pick the look of the pictures. Posts more than a week away are made one week before they go out. “Stop” ends it after the step that is running, “Carry on” picks it up again. It also stops by itself, and tells you, when credits run out.",
          "If a post could not be made, its card says why and “Try again” tries only those. Everything that is made waits in Creative Review: nothing is published until someone approves it.",
          "To make one yourself, click it: it opens in Create, filled in, and you get three ideas for it. Videos open in Video Studio, the only place AI film clips are made. Each one shows where it stands: to make, in review, approved, scheduled or published. “Back to the plan” brings you back.",
          "“Next plans by themselves” makes the plan for the next week or month three days before it starts, if you want with fresh trends. An owner or admin turns it on and sets a monthly credit limit it cannot pass. You still approve each plan, and it stops by itself when nobody does.",
        ],
        tip: "Every strategy is kept. A new one never replaces the approved one until you approve it.",
      },
      {
        id: "create",
        label: "Create",
        href: "/create",
        what: "The quickest way to a post: say what you want, pick one of three ideas, get a finished post for every platform.",
        steps: [
          "Write one sentence about what you want to post, or attach a “Picture or PDF”. Under “Or start from” are the next post in your plan, this week's strongest trend and your post that did best, already filled in.",
          "Tick every platform the post is for. Your brand's look is used; press “Look” to describe another, show an example picture or pick a ready one.",
          "Pick who to talk to (Post maker, Picture designer, Carousel writer or Video maker), and if you like a skill such as “Offer or sale” and which AI writes. Press “Show me three ideas”. Each one is a picture or a set of slides, with its words, its look and its price. No picture is paid for yet.",
          "For a video, tick “Make it a video” (it ticks itself when you type “video” or “reel”). Moving slides are free to animate. Filmed scenes are written first: read them, then press “Make the video”, which shows its price and asks you before filming.",
          "If something important is missing you are asked one question. You can answer it, say what to change and press “New ideas”, or simply pick one.",
          "Press “Make this one”. A small window shows the steps, the credits and the time, and nothing is made until you say yes. For a picture you also choose there the design (a headline and your logo set on the artwork, or the picture only) and the picture model, each with a sample. While it works you see each step, such as “Slide 3 of 5”, and “Stop” ends it: you pay only for what was made, and “Try again” carries on. Then you get the finished post, with its own text and its own cut of the picture for each platform. “More settings” has the shape, the picture model and how many pictures to choose from.",
          "Not quite right? Under “Change it”, tap a ready change or say it in your own words, such as “shorter and warmer” or “a darker table”. Each button shows its price. Earlier pictures stay to pick from, and “Earlier words” brings old text back for free.",
          "On a designed picture, “Change the words or layout on the picture” edits the headline, points and button for free: the artwork is not drawn again. “Save” keeps it and “Send to Review” asks for approval, as everywhere else. “The other ideas” stay under it, so you can make those too.",
          "Growth OS learns how you like your posts from the changes you ask for. “What Growth OS remembers” lists it: delete anything that is wrong, or add your own. Every later post follows it.",
          "It all stays in one chat: under a finished post, type what to change, ask for other ideas or ask for another post. Before you pick, “Other ideas” also takes a picture or a PDF, and the new ideas are made from it. Earlier chats are under “History” at the top, where you can search, filter by date, pin, rename or delete them. AI Studio, Carousel Studio and Video Studio have the same button. If a step fails, the reason is shown and “Try again” carries on from that step.",
        ],
        tip: "Use the studios below when you want to edit the picture instructions or each slide yourself.",
      },
      {
        id: "studio",
        label: "AI Studio",
        href: "/studio",
        what: "Pictures in detail: one idea at a time, with the picture instructions to edit, for as many platforms as you tick.",
        steps: [
          "Press “New post” and choose what it is about: “A live trend”, “The strategy” or “My own topic”.",
          "Look: describe it in your own words, show an example picture, or leave it empty and we choose. “Examples” has ready looks; “Saved” has the ones you kept.",
          "Tick every platform the post is for, then choose the post type, shape and model. The picture is cut to fit each platform at no extra cost.",
          "Press “Write the brief”. You get the words for each platform and the picture instructions to edit; no picture is paid for yet.",
          "Press “Generate”. Pick the option you like, or use “Redo this slide” on a carousel slide that came out wrong. Under “Change it” you can say what to change in the words or the picture; earlier versions are kept.",
          "Press “Save” to keep it, or “Send to Review” to ask for approval. You get one post for each platform. An owner or admin can press “Save this look” to use it again.",
        ],
        tip: "Add your logo on the Business screen to have it stamped on your pictures.",
      },
      {
        id: "carousel_studio",
        label: "Carousel Studio",
        href: "/carousel-studio",
        what: "Carousels in detail: edit every slide, and get images, a PDF or videos.",
        steps: [
          "Choose what it is about, tick every platform it is for, then press “Draft outline”.",
          "Edit the slides: the headlines, the steps, and the text for each platform. “Add step slide” adds one.",
          "Choose what to make: images, a PDF for LinkedIn, or a video per slide. Rendering is free.",
          "Check the result, then “Save” or “Send to Review”.",
          "To change the words on the slides, say what you want under “Change it”. The slides are drawn again, and “Earlier words” brings the old ones back.",
        ],
        tip: "You can leave the page while it renders. The first slide stays the cover and the last the call to action.",
      },
      {
        id: "video_studio",
        label: "Video Studio",
        href: "/video-studio",
        what: "A short video from AI clips, or from your carousel slides.",
        steps: [
          "Press “New video” and pick “AI video clips” (costs money per second) or “Motion graphics” (made from a carousel, free).",
          "For motion graphics, choose the carousel and press “Make motion video”: that is all.",
          "For AI clips, tick the platforms, press “Write the storyboard” and edit each shot: what the camera sees and the words on screen. The post text is written for each platform.",
          "Add “Voiceover” or “Background music” if you want them.",
          "Press “Make the video”. The price is shown and you confirm it before anything paid is made.",
          "“Redo this shot” remakes one shot only. When it is right, “Save” or “Send to Review”.",
        ],
        tip: "Shots already made are kept and not paid for twice. One video can never cost more than the limit shown.",
      },
      {
        id: "blog",
        label: "Blog",
        href: "/blog",
        what: "Articles in your brand's design, approved and then published to your website.",
        steps: [
          "Press “Draft with AI” and answer the short questions, or “New post” to write it yourself.",
          "Edit the text, pictures and design, and check it with “Preview”.",
          "Press “Send for approval”. The approver presses “Approve” or “Send back”.",
          "“Publish to your website” works for a connected WordPress, Webflow or own website. Otherwise press “Download”.",
        ],
        tip: "Changing an approved article means it needs approval again. Websites are connected in Channels.",
      },
    ],
  },
  {
    section: "Review & publish",
    blurb: "Have someone sign posts off, then send them out.",
    entries: [
      {
        id: "review",
        label: "Creative Review",
        href: "/review",
        what: "Every saved post in one queue, to check, change and approve.",
        steps: [
          "Filter by brand, platform, type or status. “Sent to me” shows what is waiting for you.",
          "Open a post to see it as it will look. Add a comment, a file or a link for the reviewer.",
          "Press “Send for review” and choose who should check it. If your workspace has approval steps, the post goes to step 1 and moves on each time it is approved.",
          "The reviewer presses “Approve”, or “Send back” with a note on what to change.",
          "“Replace” swaps the picture or video, and “Revise with AI” rewrites the words.",
          "“Import” brings in a design you made somewhere else.",
        ],
        tip: "Approving needs Full access to Creative Review. Where your plan requires approval, someone other than the writer does it.",
      },
      {
        id: "calendar",
        label: "Calendar",
        href: "/calendar",
        what: "Every post with a date on one month: scheduled, published or failed.",
        steps: [
          "Move between months with the arrows, or press “Today”.",
          "Click a day to see its posts, or “Create post for this day”.",
          "Click a post to view it, change its time or cancel it.",
        ],
      },
      {
        id: "publishing",
        label: "Publishing",
        href: "/publishing",
        what: "Post now or schedule to Instagram, Facebook, LinkedIn, YouTube and X, and see how every post went.",
        steps: [
          "“Ready to publish” lists what can go out. Open one and choose the channels.",
          "Press “Post now”, or pick a date and time at least 5 minutes ahead and press “Schedule”.",
          "“New post” lets you write one by hand and see a preview.",
          "“Recent activity” shows each post's state. “View live” opens it; a failed one says why and offers “Retry now”.",
          "Pictures and videos our studios made with AI are labelled as AI on Instagram and YouTube. For your own files, tick “These files were made with AI” when that is true.",
        ],
        tip: "“Post now” is public and cannot be taken back from here, so it asks you to confirm. Connect your accounts in Channels first.",
      },
    ],
  },
  {
    section: "Results",
    blurb: "See what worked, and answer the people who respond.",
    entries: [
      {
        id: "analytics",
        label: "Analytics",
        href: "/analytics",
        what: "What happened after publishing: engagement, likes, comments, views and your best posts.",
        steps: [
          "Choose the brand, date range and channel.",
          "Press “Refresh now” for new numbers, or “Export CSV” to take them away.",
          "Open a top post to see its own figures.",
          "Press “Get advice” for AI notes on what is working. The cost is shown first.",
        ],
        tip: "Numbers appear within 12 hours of a post going out. “Best time to post” needs at least 5 posts with results.",
      },
      {
        id: "leads",
        label: "Leads",
        href: "/leads",
        what: "Everyone who commented on your Instagram posts, and whether they were sent your message.",
        steps: [
          "Press “Sync comments now” to bring in recent comments.",
          "Filter by post or message status.",
          "“Retry failed” sends failed messages again. “Export CSV” downloads the list.",
        ],
        tip: "This needs a connected Instagram professional account.",
      },
      {
        id: "automations",
        label: "Automations",
        href: "/automations",
        what: "Send a private message when someone comments a keyword on your Instagram post.",
        steps: [
          "Choose the post: one published here, or one “Already on Instagram” by pasting its link.",
          "Add the trigger keywords and try a comment to see whether it would match.",
          "Write the private message, with an optional link and public reply, then press “Save automation”.",
        ],
        tip: "One automation per post. Instagram allows one message per comment, within 7 days of it.",
      },
    ],
  },
  {
    section: "Team",
    blurb: "Hand work out, and check it when it comes back.",
    entries: [
      {
        id: "ask",
        label: "Ask AI",
        href: "/ask",
        what: "Have your plan and posts made from one message, ask about your work, and get drafts, from the model you choose.",
        steps: [
          "Tell it about your business and what you want, for example 'We bake bread for offices, our site is breadbar.com. Make me a month of posts'. It shows a card for each step: “Save these details”, “Start making it”, then “Approve and make the posts” and “Put them on the schedule”.",
          "Each card says what will happen and what it costs. Nothing happens until you press it, and the same access and limits apply as on the screens. The card of a plan shows how far it is, and offers the next step when it is ready.",
          "It can also set up plans that make themselves (“Turn it on”). Posts are checked and approved in Creative Review, not in the chat.",
          "Or type a question, for example 'What is overdue?' or 'Write three captions for our next campaign', and press “Send”.",
          "Choose the model and how hard it thinks below the box. The likely cost in credits is shown before you send.",
          "Attach a picture or a PDF with the paperclip, such as a brochure to fill in the business profile from.",
          "It looks things up as you: it sees only the screens you can open.",
          "Ask it to make a task, give one to someone, move a due date or send one to be checked. It shows a card, and nothing happens until you press the button on it.",
          "Press “Stop” to end an answer. What was written is kept and charged for; a failed answer costs nothing.",
          "“New chat” starts over. Pin, rename, delete, or put a chat in a project from the dots beside its name.",
          "Owners and admins choose which models the workspace may use under “Models”.",
        ],
        tip: "Your chats are private to you. Everyone except Viewers can use it, and a person's monthly credit limit applies.",
      },
      {
        id: "projects",
        label: "Projects",
        href: "/projects",
        what: "Each piece of work with its brief, its tasks and how far along it is.",
        steps: [
          "Press “New project”: name it, choose the brand, and write the brief and goals. Add a lead, a team and dates if you like.",
          "Open a project to see its progress and its own board. “New task” there adds the task to the project.",
          "A task can also carry a format, a size, where the request came from, reference links and an estimate.",
          "The percentage counts each task by how far along it is, and shows time logged against the estimate.",
          "Use “Change” to edit the project or mark it done. “Delete” removes the project and keeps its tasks.",
          "Owners and admins can press “Client access” to invite a client to a project. Copy the link and send it to them yourself.",
          "A client sees task titles, due dates and stages. On a task, accept the work, then press “Send to client” for their approval.",
          "Tick “Show this to the client” on a comment they should read, or “Hide this task from the client” for internal work.",
        ],
        tip: "Making and changing projects needs Full access to Board. Anyone who can see the Board can see them.",
      },
      {
        id: "board",
        label: "Board",
        href: "/board",
        what: "The team's tasks in columns, as a list, on a timeline or on a calendar.",
        steps: [
          "Press “New task”. Say what needs doing, then pick “Who does it”, “Who checks it”, the priority and a due date.",
          "Drag a card between columns, or open it to comment, add files and change details. Type @ to mention someone.",
          "When the work is finished, press “Send to be checked”.",
          "The checker presses “Accept”, or “Send back” with what needs to change.",
          "Inside a task, “Add a subtask” breaks it into pieces. A subtask has its own person, date and column.",
          "Set “Done” to say how far along a task is, and use the “Time” tab to log what you spent, such as 1h 30m.",
          "Tick several boxes in a filter to see more than one column, priority or person. In the list, sort by up to three things.",
          "“Assigned to me” shows only your own tasks. Once you have teams, “Any team” can show one team’s tasks.",
          "Press “Save view” to keep the layout, filters, grouping and sorting you have set, under a name. Pick it from “Saved views” next time. Only you see your views.",
          "“Timeline” draws a bar from each task’s start date to its due date. Switch between “Weeks” and “Months”, and click a bar to open the task.",
          "“Calendar” puts each task on the day it is due. Drag one to another day to move it, or use the + on a day to add one.",
          "In the “Versions” tab, add the work as V1, V2 and so on: pictures, PDFs or videos. “Compare” shows two side by side, and feedback stays with its version.",
          "“Accept” or “Send back” is recorded on the newest version. After accepting, press “Mark as delivered”.",
          "A task can be linked to a “Post in Creative Review”. Paste a screenshot into a comment to attach it.",
        ],
        tip: "Only the checker, or someone with Full access to Board, can move checked work to Done.",
      },
      {
        id: "workload",
        label: "Workload",
        href: "/workload",
        what: "What each person is carrying, who has room, and how much was done on time.",
        steps: [
          "Each row shows a person’s open and overdue tasks and the work left on them. Click a name to see the tasks.",
          "Choose the period to see the time logged, what was finished and how much of it was on time.",
          "Someone with nothing open is marked “Free”. The Dashboard also shows the team’s deadlines.",
        ],
        tip: "Work left comes from the estimates on tasks, so add an estimate to get useful hours.",
      },
      {
        id: "files",
        label: "Files",
        href: "/files",
        what: "Every file and link from tasks, all versions, the final files and the pictures of your posts.",
        steps: [
          "Search, or narrow by kind, brand or project.",
          "Choose “Final files” for what has been accepted, and use the download button on a file to save it.",
          "The name under a file opens the task it belongs to.",
        ],
        tip: "Files are added on a task, in its “Versions” or “Files” tab.",
      },
      {
        id: "task-rules",
        label: "Task rules",
        href: "/task-rules",
        what: "Small jobs the Board does by itself. Both rules are off until you turn them on.",
        steps: [
          "Turn on 'Remind about overdue tasks' to tell people when a due date passes, once or again every few days.",
          "Turn on 'Add a subtask when work is sent back' to turn the checker's note into a 'Fix' subtask for the person doing the task.",
          "The list underneath shows what the rules have done; each line opens the task.",
        ],
        tip: "Changing a rule needs Full access to Board. Reminders go out around 10 in the morning, India time.",
      },
    ],
  },
  {
    section: "Settings",
    blurb: "Your account, your channels and who can do what.",
    entries: [
      {
        id: "settings",
        label: "Settings",
        href: "/settings",
        what: "Your account and how the app looks. Owners and admins also control the workspace here.",
        steps: [
          "Change your name, change your password by email, or sign out.",
          "Switch between dark and light, stop the “Moving background”, and turn email notifications on or off.",
          "Owners and admins can rename the workspace, change how many people use it and what describes them, and use the “Safety switches” to pause AI spending or everything going out.",
          "They also find credits and billing, and the security and activity log, from here.",
          "Under “Your data” they download everything as a zip file. Only the owner can delete the workspace, and has 30 days to change their mind.",
        ],
        tip: "Posts that fall due while publishing is paused are marked failed, not sent later by themselves.",
      },
      {
        id: "channels",
        label: "Channels",
        href: "/settings/channels",
        what: "Owners and admins: the social accounts and websites this workspace publishes to.",
        steps: [
          "Choose the brand, press “Connect New Channel” and sign in on the platform.",
          "“Check now” tests a connection. “Reconnect” fixes one that has stopped working.",
          "Connect your website under Websites to publish blog articles to it.",
        ],
        tip: "Instagram needs a Business or Creator account. Your plan sets how many channels you can connect.",
      },
      {
        id: "ai_apps",
        label: "AI apps",
        href: "/settings/ai-apps",
        what: "Use Growth OS from Claude or another AI app, with your own access.",
        steps: [
          "Press “Copy the address”. In Claude, open Customize, then Connectors, add a custom connector and paste it.",
          "Sign in when it asks, choose the workspace, and choose what the app may do: look things up, prepare steps for you, or also carry out everyday steps when you say yes.",
          "Then ask it, for example 'Where am I in Growth OS, and what should I do next?' or 'Make me a plan for next week'.",
          "A step it prepares comes with a link. Open it, read what it does and what it costs, and press the button. Posting, plans that repeat and approving a plan always need your button.",
          "“Remove” stops an app at once. Changing your password removes all the apps you connected.",
          "Owners and admins see everyone's apps, and can switch this off for the whole workspace.",
        ],
        tip: "What the app reads is sent to the company behind it. It never gets your password, and never more than your own access.",
      },
      {
        id: "team",
        label: "Team & access",
        href: "/settings/team",
        what: "Owners and admins: who is in the workspace and what each person can reach.",
        steps: [
          "Press “Invite”, choose a role, then “Create invite link”. No email is sent from here: send them the link yourself.",
          "Open a person to change their role, set a monthly credit limit, or change what they can reach screen by screen.",
          "“View as” shows you the app as they see it.",
          "“Suspend” blocks someone and keeps their work and settings. “Remove from the workspace” takes them out.",
          "“Roles” makes your own roles, such as Writer or Designer: start from a ready-made one, set each screen, then give it to people or invite them to it. Changing a role changes everyone who has it.",
          "“Teams” groups people, such as your editors. The Board can then show one team’s tasks.",
          "“Approvals” sets up to three approval steps for posts, such as editor then manager: give each a name and choose who approves it, then press “Save”.",
        ],
        tip: "Each level includes the ones before it: None, View, Edit and Full. None hides the screen and refuses it.",
      },
      {
        id: "platform",
        label: "Platform",
        href: "/settings/platform",
        what: "Owners and admins: whether everything is working.",
        steps: [
          "Read the line at the top, then the card for each area.",
          "Look at “What went wrong in the last 7 days” and open an item to deal with it.",
          "Press “Check again” after fixing something.",
        ],
      },
      {
        id: "signing_in",
        label: "Signing in",
        href: "/settings",
        what: "How you get in, and why a screen or button may be missing.",
        steps: [
          "Sign in with your email and password, or press “Email me a code instead” and type the code we send you.",
          "“Forgot password?” on the sign-in page sends a reset link.",
          "To join a team, open the invitation link you were given and sign in or create an account.",
          "In the menu, press a heading such as Research or Team to open or close it. The group of the screen you are on is already open.",
          "Screens you have no access to are not in the menu. An owner or admin can change that in Team & access.",
          "The bell at the top holds your notifications.",
          "For help at any time, press the round button at the bottom right: ask the assistant, or “Talk to our team”.",
        ],
      },
    ],
  },
];

/** The order to do things in the first time. `id` is a screen above. */
export const MANUAL_QUICK_START: readonly { id: string; text: string }[] = [
  { id: "business", text: "Fill in your business profile, logo and voice, and save." },
  { id: "intelligence", text: "Generate the report and read what it says about you." },
  { id: "trends", text: "Run a scan to see what is worth talking about." },
  { id: "strategy", text: "Generate a plan, approve it and press “Make the posts”." },
  { id: "create", text: "Or say in one sentence what you want to post, and pick one of three ideas." },
  { id: "review", text: "Approve it, or send it back with a note." },
  { id: "channels", text: "Connect the accounts you publish to." },
  { id: "publishing", text: "Post it now, or schedule it." },
  { id: "analytics", text: "Come back in a few days to see what worked." },
];

export const MANUAL_PROMISES: readonly { title: string; text: string }[] = [
  {
    title: "AI work shows its cost before you start it.",
    text: "Credits are shown on the button or beside it, and video asks you to confirm the price. Trend Alerts and plans that make themselves run on your schedule, inside the monthly limit you set.",
  },
  {
    title: "Nothing is posted without someone choosing to.",
    text: "A post goes out only when a person presses “Post now” or “Schedule”, and where your plan requires approval it must be approved first.",
  },
];

export const MANUAL_WORDS: readonly { term: string; text: string }[] = [
  { term: "Workspace", text: "Your company's private space: its people, plan, credits and content. No other customer can see it." },
  { term: "Brand", text: "One business or product line, with its own logo, voice, channels and content." },
  { term: "Channel", text: "A connected social account that posts can be sent to." },
  { term: "Credits", text: "What AI work is paid with. Your plan gives an amount each month." },
];

export function visibleManual(role: string, features: ScreenFeatures) {
  const groups = MANUAL_GROUPS.map((g) => ({
    ...g,
    entries: g.entries.filter((e) => canOpenScreen(e.id, role, features)),
  })).filter((g) => g.entries.length > 0);
  const byId = new Map(groups.flatMap((g) => g.entries).map((e) => [e.id, e]));
  const quickStart = MANUAL_QUICK_START.flatMap((s) => {
    const entry = byId.get(s.id);
    return entry ? [{ ...s, label: entry.label, href: entry.href }] : [];
  });
  return { groups, quickStart };
}
