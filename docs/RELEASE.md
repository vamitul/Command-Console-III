# Release material

What a user of Command Console III should know, gathered for the release note and the user
documentation. Written for a scripter, in the user's terms, not the code's. Each line
names the brain entry with the evidence.

It is kept by subject, never by date: a task that changes what a
user sees, can do or must work around edits the line for that subject, in the same PR
. When something stops being true, its line is rewritten or removed. The release note
is drafted from this page; what changed since the last release is in git.

## Features

### Requirements

- **Installed from Adobe Exchange**, through the Creative Cloud app, with the plugin id `9b51f949` and the name **Command Console III** in the **Plug-Ins** menu. A first install shows there at once, with no InDesign restart; the Creative Cloud app installs it into every InDesign on the computer at once. **`:help`'s first line names the version** (`Command Console III 1.0.0`).

- **If you had the beta**, remove it from the Creative Cloud app once 1.0 is in. 1.0 shares its saved data, and usage data keeps one choice and one ID for both.

- **The icon is a blue tile with a white `>III` prompt**, after Command Console II's `>_` and its
  two blues, in the Plug-Ins menu and the Creative Cloud plugin list. A collapsed panel shows the
  prompt alone, with a little space around it, in the same two blues on every theme.

- **InDesign 2026 (21.x) or later**, on Windows or macOS. Most behaviour was measured on Windows in 2026 (21.6) and 2027; macOS beta testers report it working. InDesign 2027 runs the console and the panel from 22.0.1; see Known issues for 22.0. It also loads in InDesign 2025, which runs the console, both engines and Preferences, but 2025 is not supported.
- **The panel's page comes only from the plugin itself.** A build asks for no web domain for its page, so nothing loaded from elsewhere can reach the panel's link to the plugin. The link itself stays open to local and remote content: InDesign 2025 drops every message the plugin sends a local-only page.

### The console

- A REPL panel inside InDesign with two engines, **ExtendScript** and **UXP**, switched from the
  status bar's engine button. Both engines' entries can share the output. The engine
  button in the status bar picks what Enter runs. The chips at the top (ExtendScript, UXP, All)
  only filter which entries the output shows; a chip never switches the engine.
  Switching the engine moves the filter to it, unless you set the filter to the other engine or
  to All.
- A CodeMirror input with highlighting, auto-indent, bracket closing and wrapping.
- **Code is coloured as in VS Code with the One Monokai theme**, in the input and the Init editors: an object in a chain (`app`, `pages` in `app.activeDocument.pages[0]`) is coloured apart from the property at its end, method calls and parameters have their own colours, and brackets are coloured by nesting depth, as in VS Code. A closing bracket with no opener shows in red. Each of the four InDesign themes has its own tuned palette.
  **Enter runs, Shift+Enter is a new line**. Arrow Up/Down walk the input history from
  the first or last line.
- **Metacommands:** `:cls [all|uxp|es]` clears the output (the active engine by default),
  `:history clear` clears the input history, `:reset` resets the ExtendScript session, `:help`
  .
- **Undo per command** (status bar toggle): a command is one named step in Edit > Undo.
- **Init script** per engine, run before every command; a broken one warns and the command still
  runs. Each is a file in the data folder (below): `init.jsx` for ExtendScript, `init.idjs` for UXP, read before every run, so you can also edit it in any editor and the next command uses it. A missing or unreadable file means no init script, never a failed command. It is edited in Preferences in a code editor (line numbers, highlighting; Enter is a new line), with **Format** (Prettier; ExtendScript gets no trailing commas), **Load…** and **Save…**. The file picker opens over the Preferences window, which stays open with your edits; a file over 1 MB is refused. On UXP its `const`/`let`/`function` declarations are visible to the command.
- **Sample init scripts**, one per engine: `samples/init.jsx` and `samples/init.idjs` in the plugin's source. A first start with no init scripts writes them as the init files; an init file you already have is never replaced. Both give every command `doc` (the front document, or the sandbox copy on an agent's sandbox run), `sels` (the selection as an array), `sel` (its first item) and `page` (the page in the front window); each is `null` (`sels` empty) when there is nothing to give, never an error. The UXP one also lets you write InDesign's enumerations and classes by bare name, as in ExtendScript (`LinkStatus.NORMAL`, `Rectangle`); `Text`, `Event`, `Image` and `Document` keep UXP's own meaning there. A command may still declare its own `doc`.
- **A docked panel stays docked** (Preferences › General › Dock the panel at launch, on by default). InDesign drops every docked plugin panel when it starts, Adobe's own included, and the panel used to come back floating, or not at all. Now, when the panel was docked at the last quit, it reloads InDesign's workspace once at launch, and the panel is back where you left it. It reloads the whole workspace, so other plugin panels you had docked come back too, and the launch takes a few seconds longer then; with the panel closed or floating nothing happens. Measured on Windows in InDesign 2026; a copy loaded from source in the UXP Developer Tool is not restored.
- **Panel size:** the panel can be made as small as 600 x 450 (it was 850 x 650), so it fits beside a document. At that size the Console and the Inspector show every control; below about 475 px wide the Console's status bar labels would wrap. Preferences is its own fixed 720 x 520 window.
- The panel follows InDesign's interface brightness, all four themes, from the moment it opens, and follows a switch between the Medium Light and Light themes too. From Light to Medium Light, InDesign sends the panel no signal: the panel catches up when the Preferences window closes, or after a command that changed the brightness, and no longer checks twice a second.
- **The Krommatine signature** sits faintly at the bottom right of the panel, under both the Console and the Inspector; it glows softly, and stays still when Windows is set to reduce animations. Click it to open krommatine.eu in your default browser; InDesign first asks whether the plugin may open the page. The panel menu's **Show Documentation** opens Command Console III's page there, the same way.
- **Readable in every theme**: text, errors and warnings reach 4.5:1 contrast in all four brightness themes, and the colours that tell value types apart about 4:1, so the medium-dark and medium-light themes are no longer the hard ones to read. A selected row and the log lines' bands no longer dim the text on them, and a focused field shows a clear accent border.
- **High contrast** (Preferences › General › Contrast) applies to the whole panel, the console and the Inspector alike, and to the Preferences window itself as soon as you choose it: every text colour, the type colours included, reaches 4.5:1 in every theme, and field edges and separators are drawn more strongly. A contrast chosen in the Inspector's preferences before this version carries over.
- **What you can click in the output looks clickable**: a value that opens (an object, an array, a DOM object) and an enumeration's "or N others ▾" sit on a button fill with a little padding, and turn to the selection colour on hover.
- **Font size** scales the input and output; the chrome stays fixed.
- **Console font:** Source Code Pro (the default), JetBrains Mono or Fira Code, chosen in Preferences > General; it applies to the input, the output and the Init editors, and the Init editors show a new choice before OK. All three ship with the plugin, with real bold and italic faces; Fira Code has no italic design, so its italic is a slanted upright.
- **Ligatures** (Preferences > General, off by default): JetBrains Mono and Fira Code can draw operators such as `=>` and `!==` as single symbols. Source Code Pro has none, so the switch is greyed out for it.
- **Toasts:** short hints float under the top bar for 8 s (paused while the pointer is on them),
  with **Don't show again**; Settings counts the hidden ones and resets them. The
  first: "did you mean to `await` it?" when a UXP result holds a Promise; and a
  reminder that `$M` is not kept when a UXP command uses it.

### Running code

- **Modern JavaScript on ExtendScript:** the panel transpiles with Babel to ES3, and polyfills
  supply ES5+ methods, `Map`/`Set` and `JSON`. Classes (`extends`, `super`,
  statics), spread, destructuring, `for…of` over arrays and Sets, generators and object spread
  all run. A toggle bypasses Babel. If Babel itself cannot be
  loaded, the command does not run and says so, and the console stays usable: run it again, or
  turn Babel off.
- **A UXP command shows its last value, as ExtendScript does**: with several
  statements, a final expression gives the value (`const d = app.activeDocument; d.name`), no
  `return` needed; an agent's code works the same way. A command that ends in a declaration, an
  `if`, a block or a loop gives `undefined`, and an explicit `return` still gives its own value.
- **UXP runs a command synchronously unless it uses `await`** at its top level, as ExtendScript
  does; with `await` it gets top-level `await`. A Promise in the result is
  shown as `Promise`, never silently awaited, and a toast asks whether you meant to `await` it.
- **Session memory on ExtendScript:** `$M` persists between commands until `:reset`; a `var` or
  `const` in a command is that command's own, since commands are evaluated in a function
  .
- **Emoji and any Unicode** in a command arrive intact on both engines.
- Commands may run for as long as they need: there is no timeout, and the Run key shows the
  running state. If the panel cannot hand a command to InDesign at all, the entry
  says so and the console is free again.
- **Stop waiting**: a UXP command still running after 30 seconds offers Stop waiting
  beside "running…". It frees the console and any waiting AI agent at once; the entry says the
  command may still be running in InDesign, and nothing it logs or returns after that is shown.
  It does not stop the command: nothing can. An ExtendScript command has no Stop waiting, since
  InDesign itself is busy until it ends.

### Results

- A custom value tree renders every result and every `console.log` part: arrays, objects,
  class instances (with their class name), `Map`/`Set`, functions, dates, regexps, errors, and
  InDesign values: natives (`[Page]`), collections (`Pages (3)`) and enums
  (`Justification.LEFT_ALIGN`). The chevron that opens a value sits
  centred on its line, in every console font and size.
- **An enum value names the one enum it was read as**. Many enums share a value
  (`NONE` is in 40, with the same number), and the value itself does not say which one it came
  from. The console reads it from where your command got it: `app.textWrapPreferences.textWrapMode`
  shows `TextWrapModes.NONE`; so does `TextWrapModes.NONE`; the keys of `obj.properties` are
  named by `obj`'s class, any other object's keys by the property of that name. When nothing
  says (a variable, an array you built), the console guesses, and says so: the pick in italics,
  then `or 39 others ▾`. The guess is first an enum whose name your command echoes
  (`var m = app.textWrapPreferences.textWrapMode; m` guesses `TextWrapModes.NONE`, any case, four
  letters or more), else the one most properties use. Click `or 39 others ▾` for every candidate
  in a card, likeliest first, each a link; a collapsed preview marks a guess with `?`. The card
  takes the keyboard focus when it opens, so Tab moves through its links; it closes when focus
  leaves it. A command whose result shows a guess also raises a toast that explains
  it ("Don't show again" hides it for good).
  With no dictionary yet, the value shows every enum, `A.X| B.X`.
- **Each value type has its own colour**, and a typed value is a bold chip naming it.
- ExtendScript extras: `File`, `Folder`, XML, `UnitValue`, `Reflection` (as a tree of its
  members), `NaN`/`±Infinity` by name; the polyfills' own objects carry a `polyfill` tag
  .
- UXP extras: `BigInt`, `Symbol`, `Promise`; a UXP class instance (a `File` entry, …) opens as a
  tree of its properties, as browser devtools show it.
- Long values wrap inside their entry; nothing scrolls sideways. A short key
  stays whole, in a log line and on a nested row that is still collapsed: keys are no longer
  broken mid-word (`pages:` showed as `page` and `s:`, `selection:` as `selectio` and `n:`)
  .
- **Max depth** (Settings, 1–20, default 4) limits how deep a result is expanded. **Preferences** is its own dialog (the gear in the top bar): categories General, Memory, Inspector, ExtendScript Init, UXP Init and AI agents; OK applies everything, Cancel, Esc or the title bar's × change nothing (in an Init editor the first Esc only leaves the editor, so an unsaved script is not lost to one key; Enter on a list or a fold opens it rather than pressing OK), and a ↺ appears beside a value that is not its default. The window has the system's light title bar and a fixed size (720 × 520). Its number fields look like InDesign's own: a dark field with a chevron pair on the left. Click a chevron or press ↑/↓ to step (Shift: ten at a time), hold to repeat; typing is committed when you leave the field or press Enter, and Escape drops it.
- **Errors** show their name, message, the line in your command, and on UXP a stack of your own
  frames only (`at b (line 5)`). An `Error` returned as a value is shown as
  data, not as a failure. An ExtendScript error no longer carries a "stack" that repeated your whole
  command and init script: ExtendScript lists no frames of your own,
  so its name, message and line are what there is.
- Log lines carry a level icon: error, warning, plain.
- A UXP result holding many enum values comes back as fast as one holding numbers: 1,000 of them took about 3 s longer before 1.0.
- ExtendScript commands that log a lot run much faster: 10,000 `console.log` lines take about 2 s instead of 99 s. As before, an ExtendScript command's log lines appear when it ends.
- A long string logged or returned from ExtendScript comes back in seconds: 1.5 million characters take under 1 s, or about 4 s when most of them are accented letters, line breaks or quotes. Before, a string that size took minutes and kept InDesign busy all the while.
- **Copy a result**: right-click any result, any row of a result tree, or any log line.
  **Copy as text** gives the value as you read it, as indented `key: value` lines; a string on
  its own comes without quotes. **Copy as JSON** gives valid JSON: `NaN` and `Infinity` become
  `null`, an `undefined` key is left out, and what JSON cannot hold becomes a string (an enum
  `"Justification.LEFT_ALIGN"`, a unit `"12 mm"`, a date in ISO form, a function its source).
  A key named `__proto__` is copied like any other.
  A `File` or `Folder` (and a UXP file entry whose `nativePath` was sent) also copies its
  path three ways: **native** (`C:\Users\me\a b.txt`), **escaped** as a string literal you can
  paste into code (`"C:\Users\me\a b.txt"`), and **ExtendScript** (`/C/Users/me/a b.txt`).
  Right-click a part of a log line and it also offers the whole line; with text selected in the
  output, **Copy selection** comes first. The Menu key or Shift+F10 opens the menu on a focused
  row. A copy holds everything below the row, open or closed, long strings in full. A toast
  confirms it (naming the size above 1 MB); "Don't show again" silences it. An enum copies as the
  name the console shows when the dictionary is sure; where the console guesses, it copies every
  enum that shares the value.

### History and persistence

- Output, input history and settings survive an InDesign restart. A command is saved
  before it runs, so one that crashes InDesign is still in the history. After the restart it says
  "No result was saved: InDesign quit or crashed while this command ran…" instead of showing
  "running…" for ever, and an agent reading the history sees it as failed.
- A hand-edited or damaged `settings.json` loses only its bad values: each falls back to its
  default on its own. An Init script that was not text used to make every command of its engine
  fail.
- Up to 10,000 entries and 10,000 history lines by default (both settable); the oldest go first,
  and the first trim says so on screen.
- Each installed InDesign version keeps its own output, history and settings, in
  `Command-Console-III\IDSN\Version <major>` under your user data folder (`%APPDATA%` on Windows,
  `~/Library/Application Support` on macOS), as Command Console II does. The data outlives
  uninstalling and reinstalling the panel. The files: `console.jsonl`, `settings.json` and the
  init scripts `init.jsx` and `init.idjs`. The first time this version opens, init
  scripts kept in `settings.json` move into those files; each leaves `settings.json` only once its
  file reads back whole. If an init file was already there with different text, the
  `settings.json` copy is kept beside it as `init-from-settings.jsx` or `.idjs`.
- A command no longer waits for the whole history to be saved before it runs: each command adds
  its lines to the end of `console.jsonl`, under 1 ms at 10,000 entries, where rewriting the
  file took up to a third of a second. Results are saved the moment they
  arrive. The first time the panel opens, an existing `console.json` moves into `console.jsonl`
  and is deleted once the new file reads back whole. A crash part-way through a save loses at
  most the line being written.
- When upgrading from an early build, the console's earlier data moves into that folder the first
  time the panel opens; the old copy stays where it was.

### The Inspector

- The **Inspector** tab documents the scripting objects of the InDesign it runs in, read live
  from its scripting dictionary, plugins' classes included. It opens
  on `Application`, and keeps its place and history while you switch to the Console and back; the
  Console keeps its own place too.
- **Search field** at the top, the Preferences gear beside it: a class name, its initials (`tf` for `TextFrame`),
  `Class.member`, or a member alone (`contents`). With advanced search on, `type:Swatch` finds
  the members of that type and `help:baseline` searches the help. ↑/↓ choose, Enter goes (only while matches show), `/`
  puts the cursor in the field. After a pick, from here or the class list, the keyboard focus is on
  the class page, so the arrow and page keys scroll it. Every search and filter field has a × that empties it.
- **Back and forward** buttons (or Alt+← / Alt+→), and a strip of the classes you have visited,
  the current one first. Following a new link drops the forward history, as a browser does.
- **The class list** (the button left of Back) opens over the page, by suite or A–Z, with a
  filter; the list scrolls inside it. Its foot names the InDesign version the dictionary
  is from.
- **A class page:** its kind (**N** native object, **C** collection, **E** enumeration), what it
  extends, its help with every class name a link, its subclasses, and where it is returned or
  held. Members are grouped into Properties, Methods and Constants (Values for an enumeration),
  each section folding, with a shortcut strip and a member filter that empties when you change
  class. A click on a member opens its full help, type, access, arguments with their defaults, and
  the other classes that have a member of the same name.
- **Help is set out in parts**: the description first, then each note, type clause
  (`Can return`, `Can accept`, `Can also accept`), grammar, range and `(Optional)` as its own
  paragraph, a little smaller, under a short rule; a note is in italics. A help line in the
  member list shows the description's first sentence only, the rest in its tooltip; `help:`
  search looks in all of it.
- **Help is tidied, not reworded** (except the few corrections below): stray spaces and `. .` removed, a missing full stop added,
  a lowercase first word capitalised (names like `iOS` left alone), and InDesign's doubled words
  ("the the", "text text") removed. The first time the panel opens after this update it reads
  the dictionary again, once (about 6 seconds).
- **Every type is shown**, `undefined` and `any` included. Where the dictionary declares `any`
  but the help names the types, they are shown with a `≈`. A type of more than four kinds shows
  the first three and `+N`; more than ten show as `any of N types`, which opens a filterable list.
  InDesign's internal base classes, which some `parent` help texts name (`UIDBasedObject`,
  `IDBasedObject`, `NonIDBasedObject`, `RootObject`), are left out: no script can use them
  . The first time the panel opens after this update it reads the dictionary again, once.
- **`Unit`** is the dictionary's word for a measurement, not an InDesign class; its tooltip says so
  . It reads as a Number, in the script's measurement unit, and can be set with a Number
  or with a string that has its own unit (`"4mm"`).
- **Corrections, marked CC3**: where InDesign's own description is wrong or baffling,
  the Inspector shows a corrected one and a small **CC3** mark; hover the mark for the reason and
  for what InDesign's dictionary says. The list is short and covers InDesign's own classes only:
  - `from` of `transform()` and `resize()` and `location` of `resolve()` are one type,
    **Location**, with every form it takes written out in JavaScript's brackets: an anchor
    (`AnchorPoint.CENTER_ANCHOR`), a point (`[x, y]`), a point in a coordinate space
    (`[[x, y], CoordinateSpaces.SPREAD_COORDINATES]`), a point on a page's rulers
    (`[[x, y], 0]`), or an anchor or fractions of the box with a bounds kind
    (`[[0.5, 0.5], BoundingBoxLimits.GEOMETRIC_PATH_BOUNDS]` is the centre). InDesign states
    these forms for `resize()` only, but all three take them.
  - `in` of `resize()` and `reframe()` shows its array as a type,
    `[CoordinateSpaces, BoundingBoxLimits]`.
  - `captures` of `addEventListener()`, `removeEventListener()` and `EventListeners.add()` is
    struck through: InDesign ignores it.
  - Properties that read `null` when there is nothing there, though the help does not say so,
    show `null` among what they return: `parentPage` of an item on the pasteboard,
    `nextTextFrame` / `previousTextFrame` of an unthreaded frame, `appliedMaster` of a page
    with [None], `associatedXMLElement` of an untagged item, and a few more.
- **What a property returns and what it accepts are shown apart**. When a
  property takes more than it gives back, its row says so: `fillColor` reads
  `returns Swatch · accepts Swatch | String` (it returns a swatch and also takes a swatch's name),
  and its detail has a Returns line and an Accepts line. Where the help
  says an empty object property returns `NothingEnum`, `null` is shown beside it: that is what
  InDesign really returns, in ExtendScript and UXP alike. `type:` search finds a
  member by either side. The first time the panel opens after this update it reads the
  dictionary again, once.
- **Text size** scales the class page and the class list; the toolbar, the strips and the filter
  fields stay fixed, as the console's chrome does.
- **Preferences › Inspector:** text size, density, member order (A–Z or as declared;
  an enumeration's values always as declared), help in the list (none, first sentence or full),
  full method signature (`Type name(arg:Type, [optional:Type])`, as Command Console II showed it;
  on by default), enumeration codes (`1818584692 'left'`) and advanced search. Its foot says what
  the Inspector's data was generated from (InDesign's version and its DOM, with the date InDesign
  built it), whether InDesign's DOM has changed since, and has **Regenerate**: Preferences closes,
  the panel reads the dictionary again, and Preferences comes back with your unsaved changes.
- **From a console result to the Inspector**: a DOM object's class (`Page`),
  a collection (`Pages`), an enumeration value (`Justification.LEFT_ALIGN`, and each candidate in a
  guess's card), and the class and member names in `obj.reflect` underline
  under the pointer. A click opens the page in the Inspector, added to its history, so Back
  returns; the console keeps its place. Rest the pointer on a name for a card: a class's help and
  member counts, a member's type and help, or every value of an enumeration with a Copy button
  (the numbers are on the Inspector's page). The card sits above the name, centred, with an arrow
  pointing at it (below when there is no room above), and is drawn in the console's font and
  size. Names the dictionary does not have (`File`, `XML`, plain objects) are not links. The
  links take no Tab stop, so a large result is not dozens of Tab presses; a clicked link opens
  with Enter or Space. By keyboard, reach a class through the Inspector's jump field.
- **Enumerations in the Inspector** show the same card: rest the pointer on an enumeration's name, such as a property's type (`ListAlignment` beside `bulletsAlignment`), to see all its values, each with a Copy button, without leaving the page. A click still opens the enumeration's own page. In the Inspector these names keep their Tab stop.

### The scripting dictionary (for the Inspector)

- The panel reads the scripting dictionary of the InDesign it runs in, plugins' classes included,
  and keeps it in the same folder, as `dictionary.json`. It does this by
  itself only when there is no usable copy: the first time it opens in an InDesign version, or
  when the file is missing or damaged. About 6 seconds for InDesign 21.6's 1,100 classes
  .
- **When InDesign's DOM changes** — an InDesign update, or a plugin that adds, removes or changes
  scripting classes or members — the panel notices when it opens and asks rather than rebuilds
  : a toast says the DOM seems to have been updated, with **Update now**. Until you
  update, the Inspector shows the data it has. The toast comes back each time the panel opens
  while the DOM still differs; with "Don't show again", Preferences › Inspector is where you see
  it and regenerate.
- While it reads the dictionary the panel shows a progress bar and the console waits; a command
  sent meanwhile is refused with a message rather than run. If reading fails, the panel
  says why and offers Retry, which has the focus; Close or Esc gives the console back. Nothing
  under it can be reached with Tab while it shows.
- A damaged `dictionary.json` is noticed and rebuilt, also one that still parses but lacks parts the Inspector reads, which could blank the panel before; deleting the file is always safe.

### AI agents

- **AI agents can run code in InDesign through the panel**: Claude Code and
  any other client that speaks MCP (the Model Context Protocol) start a small helper,
  `@krommatine/cc3-mcp`, which links to the panel. Set it up once in your client, e.g. for Claude
  Code: `claude mcp add cc3 -- npx -y @krommatine/cc3-mcp` (Node 20 or later). `--indesign 2026`
  (or `2026,2027`) limits it to those InDesigns.
- **The helper is on npm** as `@krommatine/cc3-mcp`, open source (MIT), with the
  panel's version number. `npx` fetches the newest; `@krommatine/cc3-mcp@1.0.0` pins one.
- **Off by default.** Turn it on in Preferences › AI agents › **Allow agents to run code in
  InDesign**. While it is off the panel links to no agent, and the host refuses an agent's run or
  read even if one arrives. Turning it off cancels whatever agent calls are still waiting.
- **A helper that never answers is retried**: if the panel connects to an agent's helper and gets no welcome within five seconds, it closes that connection and tries again, instead of waiting for ever.
- **The agent gets these tools.** `run_script` runs ExtendScript or UXP code and returns the result
  as the console shows it (value or error, logs, duration). `get_context` reads the InDesign and
  CC3 versions, the open documents (name, saved, modified, path, pages), the selection and the
  ruler units. Each selected item comes with a specifier the agent can turn back into the object
  in a later script. Each document's specifier names it by its id, so it still names
  the same document after you bring another one to the front.
- **`lookup_api` looks up the scripting API in your InDesign's own dictionary**, the one the
  Inspector shows, with its corrections: exact for your InDesign version and its
  plugins, so the agent need not guess. A class name gives the class and every member, one line
  each; `Class.member` gives that member with every argument; anything else searches as the
  Inspector's search field does (`type:` and `help:` included). Until the panel has the
  dictionary (while it is generated, for instance) the agent is told to try again.
- **`inspect` reads a live object without changing it**: the agent names an object by
  its specifier (or none, for the application) and gets its property values, A to Z, a page at a
  time; or a collection's items, each with its specifier. A value that is an object comes as its
  class and specifier, a collection as its class and length, a long text cut at 2,000 characters.
  It adds no console entry and no undo step, and waits its turn like a run. An object that no
  longer exists says so.
- **`render` shows the agent a page as it prints**: one page, or its whole spread, as a
  PNG image, its longer side 1,200 pixels unless the agent asks for another size (100–4,000). The
  page is named by its position in the document (1, 2, 3…), never by its page number, so a page
  numbered "iv" is still found; with none named, the page the document's window shows. It changes
  nothing: no console entry, no undo step, and your File › Export › PNG settings are put back as
  they were. The image shows the page only, not guides, frame edges or the pasteboard.
  The image is a temporary file the helper removes itself; when the agent gave up on a render that
  was still running, it is removed when the helper ends, and files an earlier helper left behind
  (older than a day) are removed when the next one starts.
- **`screenshot` shows the agent InDesign as you see it**: the window with your
  document at its zoom, guides, grids, frame edges, the panels, and any open dialog or alert, with
  the alert's text and buttons also given as text (without the internal window names InDesign's
  browser adds). It works even while a script is stuck behind a
  dialog, because the helper takes it, not InDesign. Only InDesign's own windows are in it: a
  window of another app lying over InDesign never shows. InDesign must not be minimised. Windows
  only for now; on macOS the agent is told to use `render`.
- **`get_history` lets the agent read your console**: what you and agents ran, in
  which engine, and what came of it, newest first, a page at a time; it can keep only the runs that
  failed, or only yours. So you can say "look at what just failed" and the agent sees it. Long
  code and values are cut at 4,000 characters. It reads what the console shows: a `:cls` clears it
  for the agent too.
- **`highlight` lets the agent show you what it means**: it selects the object and
  zooms the window to it, so "this frame" is on your screen at once. A frame is selected; text is
  selected and its page shown; a page or spread is turned to; a document behind another comes to
  the front. It replaces your selection but changes nothing in the document and adds no undo step
  or console entry. Since it changes what you see, it is not marked read-only, so a client that
  asks before tools that change things asks for it too. A locked object cannot be selected, and the agent is told so; your selection stays as it was. Something highlight cannot show, such as a style, is refused before anything moves: the document in front and your selection stay as they were. Overset text is
  selected but the window cannot go to it. A story, as `outline` names it, is shown at its first
  character (it was refused before); unplaced XML text, in no frame, is
  refused in words.
- **`wait_for_selection` lets you show the agent what you mean**: the agent asks you
  to click something and waits. The console shows "<agent> is waiting for you to select something
  in InDesign" with a **Cancel** button; your runs go on meanwhile. Your next selection ends the
  wait and the agent gets it; what was already selected does not count, and neither do selections
  the agent's own scripts make. It gives up after 2 minutes unless the agent asks for longer (up
  to 10). One agent waits at a time.
- **A sandbox run tries code on a hidden copy of your document**: the agent can ask
  for its run to go on a copy instead. The copy is saved to the system's temp folder, opened
  without a window, changed by the run, optionally exported as a page image for the agent to see,
  then closed without saving and deleted. Your document is not touched: its contents, its
  modified mark and its undo history stay as they were, and an unsaved document works too. One
  exception: a new document you have never saved or changed shows as modified afterwards
  (InDesign marks it when it saves the copy); nothing in it changes. The
  agent's code reaches the copy as `sandboxDocument`; `app.activeDocument` still means your
  document, since a windowless copy can never become the active one. If a run changes your
  document anyway, CC3 undoes that one step at once and tells the agent. The run shows in the
  console with the sandbox icon. A missing link or font in the copy asks nothing. If a
  copy cannot be closed (InDesign refuses, or a run never ends), it stays open, invisible, until
  the next sandbox run closes it without saving, or InDesign quits; meanwhile `get_context` lists
  it with `hidden: true`. With only such a copy open, InDesign reports that no document is open.
- **`outline` gives the agent a document's structure in one call**: its pages (with
  their parent page and item count), parent spreads, stories (length, paragraphs, frames, overset,
  the paragraph styles used, the paragraphs with local formatting over their style, the first 80
  characters), every style family (each style with its group path, so two styles of one name in
  different groups are told apart), the layers (shown, locked, item count) and the links (status,
  page, path, and how many are missing or modified). A story's styles are every paragraph style it
  uses, in order. Each list
  gives the first 100 items (the
  agent may ask for up to 500) and says how many there are. It changes nothing. On a 120-page
  document with 121 stories and 40 links it took about 0.3 s.
- **The agent checks its ExtendScript before and after running it**:
  `check_extendscript` lists what fails in ExtendScript, and what runs with no error but gives the
  wrong result (a regex lookbehind, ExtendScript's own reading of `a ? b : c ? d : e` with the
  Babel step off), with the line. It knows whether your Babel step is on. Each ExtendScript run's
  answer carries the same warnings. It never stops a run: your code runs as the engine would.
- **The agent can read a scripting guide**: how the panel runs code, and what is known
  to work, fail or mislead in ExtendScript, UXP, InDesign's document model, text, and
  performance, as `read_guide` and as MCP resources.
- **Every agent run shows in the console**, marked with an agent icon and the client's name, plus a sandbox icon for a run on a
  copy (a long name is shortened first, never the icons), and is **one undo step**
  named `Agent: <first line>` (an agent that starts its code with a comment names the step with it,
  CC3-T144), whatever the Undo toggle says. Its code never goes into your input
  history. ExtendScript runs go through the Babel step, or not, as yours do. While a link is
  open, the status bar shows the agent's name (or "2 agents").
- **The status bar counts only agents at work**. A client starts
  its helper whether or not the agent uses it, so several sessions used to show as "7 agents"
  with none of them touching InDesign. Now a helper links to the panel at its agent's first call
  that needs the panel, and unlinks after 2 minutes without one. The agent does not notice: the
  next call links again and waits the second or two that takes. `screenshot`, `read_guide` and
  `check_extendscript` need no panel and do not link.
- **A failed agent run says whether it changed a document**. A run
  that fails halfway keeps what it did before the error, as its one undo step. Its answer now
  says `documentChanged: true` (or `false` when it changed nothing), so the agent knows to check
  or undo instead of assuming nothing happened. Edit > Undo takes the run back for you too.
- **One run at a time.** Agent runs and yours take turns: while one runs, Enter waits, and an
  agent's call waits until your command is done.
- **Several clients and several InDesigns at once.** Each client starts its own helper; the panel
  links to every helper that announces itself, and the agent names the InDesign (`2025`, `2026`)
  when more than one has the panel open.
- **How it is kept safe.** The helper listens only on 127.0.0.1 and accepts only the panel: the
  panel's own origin, and a fresh 256-bit token the helper writes to a file in your CC3 data
  folder that only your user can read. The file is removed when the agent's session ends. A web
  page or another plugin cannot reach InDesign through it. A program already running as you
  could drive InDesign directly anyway; Allow agents is your switch.

### Usage data

- **Nothing is sent unless you say so**. At the first start a short form asks
  whether to share a few usage numbers: **Share usage data** over its options, every box off, and
  **OK**. It cannot be closed any other way, and nothing is written or sent before OK.
- One line per option: **Basic usage** (helps count how many people use the plugin), **Feature use** (how
  often each feature is used, never what you run: runs per engine, runs sent by an AI agent,
  Inspector pages), **Versions** (plugin, InDesign, system) and
  **Other Krommatine plugins**. Every report holds the basic part, so checking an option checks
  Basic usage and Share usage data, and unchecking Basic usage unchecks everything. The form
  links the privacy policy for the rest.
- One small report per day. While the day is in use it is sent up to three times, each replacing the
  last; its final numbers go the next time the plugin runs. Offline, up to 30 days wait and go later
  .
- **Preferences › Usage data** changes the choice at any time, with OK, and shows the install ID
  and, folded, the last report exactly as it was sent. Turning usage data off erases what was
  sent; the plugin keeps asking the server at each start until it confirms.
- The choice is shared by every InDesign version on the computer
  (`%APPDATA%\Krommatine\telemetry`; macOS: `~/Library/Application Support/Krommatine/telemetry`).
- After an update that adds a new kind of data, the form asks once, about that item only.
- If Krommatine ever has a security incident affecting this data, a short notice appears at the
  top of the panel with a link to what happened.
- Only release builds report usage; a build from the source code has no form and no network
  access at all.

## Changes from Command Console II

- A UXP panel, not CEP; a second engine (UXP) beside ExtendScript.
- No theme picker: the panel follows InDesign's brightness.
- Enter runs; no keyboard chords: InDesign takes some before the panel sees them
  .
- `:cls` clears one engine by default.
- Results render as an expandable tree, not as text.
- Caps on history (10,000, settable) where CC II had none.
- The Inspector lists members A–Z by default, with a setting for the dictionary's own order;
  CC II sorted them always. Enumeration values keep their declared order.
- Help keeps its full stops, and a note keeps the word `Note` (CC II dropped the full stops and
  printed "Notice").
- The Inspector reads the running InDesign's dictionary, so plugins' classes are there; CC II
  shipped one. Back after a new link no longer returns to pages you left behind
  .
- Console results link to the Inspector for collections, enumeration values and reflections as
  well as DOM objects; CC II linked a DOM object's class only.
- An enum value shows the one enum it was read as; CC II printed every enum that shares it,
  `A.X| B.X`. CC II also left out enums with a single value, `NothingEnum` among them:
  `NothingEnum.NOTHING` printed as three other enums.

## Limitations

- **AI agents need the panel loaded**: InDesign must be open with Command Console III
  shown at least once in the session; the agent is told so when no panel is linked. A run that is
  still going when the agent stops waiting (2 minutes by default, up to 10) keeps running in
  InDesign, and its result shows in the console. While an ExtendScript run blocks InDesign,
  `get_context` waits for it too.
- **A text specifier from `get_context` counts characters in its story:** editing the story
  before it moves what it points to. Frames and other page items are named by id and
  stay put.

- **ExtendScript has no `Promise`, `async` or event loop**, no getters/setters (a class `get` or
  `set` throws a clear `TypeError`), and no real iterators: `Map`/`Set` `keys()`/`values()`/
  `entries()` return arrays.
- **ExtendScript's regular expressions have no lookbehind, no named groups and only the `g`, `i`
  and `m` flags.** A lookbehind `(?<=…)` silently never matches, Babel step or not; a named group
  throws `Symbol is undefined` through the Babel step and never matches without it.
- **A `#target` or `#include` line is a SyntaxError with the Babel step on**: Babel cannot parse
  it. Leave it out (the command already runs in InDesign), or bypass the Babel step.
- **ExtendScript error subclasses are all `Error`:** `new TypeError(m).name` is `"Error"`, and
  `instanceof` cannot tell them apart.
- An ExtendScript error has a line only when it was thrown by your command's own code; one from
  an init-script function or Babel's helpers has none.
- **UXP keeps nothing between commands:** every command gets a fresh context, so `$M` and
  globals do not persist there. Within one command `$M` works, and an init
  script can fill it for every command. A command that uses `$M` raises a toast saying so; it
  stays quiet when the command declares its own `$M`, or only mentions it in a string or a
  comment. Keeping `$M` would mean running your code inside the panel itself, where
  a busy or broken command could freeze or break the panel.
- **UXP collections have no index access:** `pages[0]` is `undefined`; use `item(0)`.
- **UXP undo per command** covers what a command does before its first `await`; each change
  after it is an undo step of its own. A command without `await` is one step whole.
- **An init script that uses `await` makes every UXP command async:** a returned Promise is
  then awaited again, and the hint does not appear.
- No guard on breadth: an enormous array or object is serialized whole.
- **A copy holds only what the engine sent.** Parts deeper than Max depth say
  `not sent: deeper than Max depth (4)` in the copy, and the toast says the copy is incomplete;
  raise Max depth and run the command again for more. An InDesign object copies as
  `[object Rectangle]`, not as a path to it.
- **The Inspector documents ExtendScript only.** UXP's objects match it, except that enums are
  objects there and every DOM object adds `constructorName` and `equals()`. Core
  JavaScript and ScriptUI are not in it yet.
- **UXP objects are minified:** The console will display the minified class name. For example, a UXP File Entry will display as `Object "n"` instead of `File`. The console will also display the properties of the object as a devtools-style tree, including the getters on its prototype chain. See CC3-T51 for details.

## Gotchas

- **The panel's right-click menu is the console's own.** On the output it copies (above);
  elsewhere in the panel it shows nothing, except in text fields, which keep Cut, Copy and Paste.
  The browser's Back, Refresh, Save as and Print are gone: Refresh reloaded the panel.

- **The ExtendScript engine keeps the old plugin code until InDesign restarts** after a plugin
  update.
- **With Babel bypassed, ExtendScript's own grouping applies:** `a ? b : c ? d : e` takes the
  wrong branch and `a || b && c` runs as `(a || b) && c`. Parenthesise.
- `for..in` over an array also lists the polyfilled methods, and over a class instance its
  methods.
- ExtendScript drops format characters (a zero-width joiner) from string literals and reads a
  NUL as a space.
- **On UXP some properties and calls give a Promise** (`doc.fullName`, async APIs); it shows
  as `Promise`. Write `await doc.fullName` to get the value.
- On UXP an `Enumerator` compares with `equals()`, never `===`.
- An invalid InDesign object is `null` on ExtendScript but still an object on UXP.
- On UXP a DOM error's name appears inside its message.
- In ExtendScript, `alert()` and `confirm()` stay InDesign's own modal dialogs. A UXP
  command has no `alert`: `alert is not defined`.
- With ligatures on, the console text loses its slight letter-spacing: the browser draws no ligatures in spaced-out text.

## Known issues

- **Typing right after switching from another program (Windows).** Coming from another program,
  one click into the panel's input does not give it the keyboard: typing and Ctrl+V do nothing,
  while the mouse works (the right-click Paste pastes). Click the panel's tab (or InDesign's title
  bar) first, then the input; docked or floating alike. The panel cannot do this for you: Windows does not let it bring
  InDesign to the front. Copying out of the panel is not affected.

- **InDesign 2027 22.0.0 (Windows): the arrow keys, Delete and Esc do nothing in the panel.** So Arrow Up and Down recall no history, the arrows do not move the cursor, and Esc closes nothing. Letters, Backspace, Home, End and the mouse work. InDesign never hands these keys to the panel, so the panel cannot fix it. Update InDesign to 22.0.1 or later, which does; 2025 and 2026 are not affected.

- **InDesign 2027 prerelease: some odd UXP errors crash InDesign.** In the 2027 prerelease
  (22.0), a Promise rejected with an Error whose `stack` was replaced by an object that throws
  when turned into text closes InDesign at once, even if your code catches it. That is UXP's own,
  not the panel's: a command that `await`s and fails this way takes InDesign down. A command that
  does not `await` and throws such an Error is reported as usual. The same shape with `message`
  replaced gives no result in a command that `await`s. Ordinary errors are not affected
  .
