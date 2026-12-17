# Privacy and usage data

**Nothing is sent unless you say so.**

The first time the panel opens, a short form asks whether to share a few usage numbers.
**Share usage data** sits over its options, every box off, with **OK**. The form cannot be closed
any other way, and nothing is written or sent before OK.

## The options

- **Basic usage:** helps count how many people use the plugin.
- **Feature use:** how often each feature is used, never what you run: runs in each engine, runs
  sent by an AI agent, and Inspector pages visited, each as a daily number.
- **Versions:** plugin, InDesign and system.
- **Other Krommatine plugins.**

Every report holds the basic part, so checking an option checks Basic usage and Share usage data,
and unchecking Basic usage unchecks everything. The form links the privacy policy.

## What happens

- One small report per day. While you work it is sent up to three times, each replacing the last;
  the day's final numbers go the next time the plugin runs. Offline, up to 30 days wait and go later.
- **Preferences > Usage data** changes your choice at any time (with OK) and shows the install ID
  and, folded, the last report exactly as it was sent.
- Turning usage data off erases what was sent; the plugin keeps asking the server at each start
  until it confirms.
- The choice is shared by every InDesign version on the computer. It is kept in
  `%APPDATA%\Krommatine\telemetry` on Windows and
  `~/Library/Application Support/Krommatine/telemetry` on macOS.
- After an update that adds a new kind of data, the form asks once, about that item only.
- If Krommatine ever has a security incident affecting this data, a short notice appears at the
  top of the panel with a link to what happened.

## What the AI agent helper does

The helper listens on 127.0.0.1 only and is off until you turn on Allow agents
([AI agents](ai-agents.md)). The code it runs goes only to your own InDesign. With Feature use
on, the usage data counts how many runs an agent sent that day, nothing more.
