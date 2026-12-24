# SuperNow

![SuperNow icon](public/icon/48.png)

SuperNow is a Chrome extension that adds a command palette and developer tools to every ServiceNow page. Press one shortcut to jump to a table, record, script or page, without clicking through menus.

It uses the ServiceNow login you already have, so there is no extra account, password or API key. You see only what your ServiceNow roles allow.

> **Version 0.4.0** has been tested against a simulated ServiceNow instance only. After setting it up, use **Run check** in Options to see what works on yours.

## Contents

- [Set up on Windows](#set-up-on-windows)
- [Set up on a Mac](#set-up-on-a-mac)
- [Update](#update)
- [Remove](#remove)
- [Features](#features)
- [Keyboard shortcuts](#keyboard-shortcuts)
- [Troubleshooting](#troubleshooting)
- [Privacy and permissions](#privacy-and-permissions)
- [For developers](#for-developers)

## Set up on Windows

### 1. Install the tools (Windows)

You need Google Chrome 120 or newer, [Node.js](https://nodejs.org) 22 or newer, and [Git](https://git-scm.com).

Open **Command Prompt** from the Start menu and check what you have:

```bat
node --version
git --version
```

If one is missing, install it, then close Command Prompt and open it again:

```bat
winget install OpenJS.NodeJS.LTS
winget install Git.Git
```

### 2. Build the extension (Windows)

In Command Prompt, run these commands one at a time:

```bat
cd "%USERPROFILE%"
git clone https://github.com/neelkhamar/SuperNow.git
cd SuperNow
npm install
npm run zip
```

This creates two things in the `dist` folder:

- **`chrome-mv3`** is the extension. This is the folder you add to Chrome.
- **`supernow-0.4.0-chrome.zip`** is the same folder as a zip file. You need it only to install SuperNow on another computer: unzip it there and add that folder to Chrome.

Git ignores `dist`, so the build is never pushed.

### 3. Add it to Chrome (Windows)

1. In Chrome's address bar, type `chrome://extensions` and press Enter.
2. Turn on **Developer mode** in the top-right corner.
3. Choose **Load unpacked** in the top-left corner.
4. Select the folder `C:\Users\<your name>\SuperNow\dist\chrome-mv3`, then choose **Select Folder**.

SuperNow appears in the list, and its welcome page opens in a new tab. Keep the `SuperNow` folder, because Chrome loads the extension from it every time it starts.

### 4. Start using it (Windows)

1. Choose the puzzle piece in Chrome's toolbar, then the pin beside SuperNow, to keep its icon visible.
2. Open your ServiceNow instance and log in. If it was already open, reload the tab.
3. Press **Ctrl+Shift+Space**. The palette opens.
4. Click the SuperNow icon, then choose **Run check**. It lists what works on your instance and changes nothing.

## Set up on a Mac

### 1. Install the tools (Mac)

You need Google Chrome 120 or newer, [Node.js](https://nodejs.org) 22 or newer, and Git.

Open **Terminal** from Applications > Utilities and check what you have:

```sh
node --version
git --version
```

If Node.js is missing, download the macOS installer from [nodejs.org](https://nodejs.org) and run it. If Git is missing, run this and follow the prompts:

```sh
xcode-select --install
```

Then close Terminal and open it again.

### 2. Build the extension (Mac)

In Terminal, run these commands one at a time:

```sh
cd ~
git clone https://github.com/neelkhamar/SuperNow.git
cd SuperNow
npm install
npm run zip
```

This creates two things in the `dist` folder:

- **`chrome-mv3`** is the extension. This is the folder you add to Chrome.
- **`supernow-0.4.0-chrome.zip`** is the same folder as a zip file. You need it only to install SuperNow on another computer: unzip it there and add that folder to Chrome.

Git ignores `dist`, so the build is never pushed.

### 3. Add it to Chrome (Mac)

1. In Chrome's address bar, type `chrome://extensions` and press Return.
2. Turn on **Developer mode** in the top-right corner.
3. Choose **Load unpacked** in the top-left corner.
4. Press Cmd+Shift+H to go to your home folder. Open `SuperNow`, then `dist`, and select `chrome-mv3`, then choose **Select**.

SuperNow appears in the list, and its welcome page opens in a new tab. Keep the `SuperNow` folder, because Chrome loads the extension from it every time it starts.

### 4. Start using it (Mac)

1. Choose the puzzle piece in Chrome's toolbar, then the pin beside SuperNow, to keep its icon visible.
2. Open your ServiceNow instance and log in. If it was already open, reload the tab.
3. Press **Option+Space**. The palette opens.
4. Click the SuperNow icon, then choose **Run check**. It lists what works on your instance and changes nothing.

## Update

Get the new version and build it again in the same folder.

**Windows,** in Command Prompt:

```bat
cd "%USERPROFILE%\SuperNow"
git pull
npm install
npm run zip
```

**Mac,** in Terminal:

```sh
cd ~/SuperNow
git pull
npm install
npm run zip
```

Then, on both:

1. Open `chrome://extensions` and press the reload icon on the SuperNow card.
2. Reload your open ServiceNow tabs.

Do not move or rename the `SuperNow` folder. Chrome ties your settings and saved scripts to its place.

## Remove

Removing SuperNow also deletes its settings and saved scripts. To keep the settings, choose **Export settings file** in Options first, and copy any scripts you need.

1. Open `chrome://extensions` and choose **Remove** on the SuperNow card.
2. Delete the `SuperNow` folder.

## Features

Open the palette with **Ctrl+Shift+Space** on Windows or **Option+Space** on a Mac, on any ServiceNow page.

### Find and open things

- **Tables and pages:** type part of a name, such as `incident` or `sys_properties`, then press Enter. The icons on a table row open its definition, form builder and configuration.
- **sys_id:** paste a sys_id and press Enter. SuperNow finds the record in any table you can read.
- **Record number:** type a number such as `INC0010001` and press Enter. **Copy link** copies a formatted link to the record.
- **Table shortcuts:** type a key such as `si` and press Tab, then type to search that table. Typing `si: ajax` and pressing Enter does the same in one go.
- **Instance switcher:** in Chrome's address bar type `hh`, a space, then an instance name, such as `hh dev1`. Add a table to open its list: `hh dev1 incident`.
- **Tab groups:** turn on **Group tabs by instance** in Options. Each instance's tabs go in a named group: green for dev, yellow for test, red for production.

These table shortcuts are included. You can change them or add your own in Options.

| Key   | Searches                  |
| ----- | ------------------------- |
| `sp`  | System Properties         |
| `si`  | Script Includes           |
| `csi` | UX Client Script Includes |
| `fs`  | Fix Scripts               |
| `br`  | Business Rules            |
| `p`   | Plugins                   |
| `uib` | UI Builder Pages          |
| `db`  | Data Brokers              |

### Work with lists and records

- **Encoded query filter:** on a list, open the palette and choose **Filter this list**. Edit or paste an encoded query, then press Enter. **Copy current query** copies the list's query.
- **XML viewer:** on a record form, open the palette and choose **View XML**. Search it, copy it, or click any 32-character id to open that record.

### Work with code

- **Background script editor:** choose **Background scripts** in the palette. You get a code editor with line numbers, named scripts, and a draft that survives a reload. SuperNow never runs a script: you press ServiceNow's own Run button.
- **Code search:** type `code search` in the palette and press Enter. On the page that opens, type the text to find and press Enter.
- **Diff editor:** choose **Diff editor** in the palette. Paste a script into each pane, or type a record's sys_id above a pane and press Enter. Nothing is saved.

### Quick commands

The palette also has **Stats**, **Cancel my transactions**, **Clear cache** and **Extend instance timeout to 1 day**.

The last two affect everyone on the instance, so they always ask first. Extending the timeout needs the admin role, and is hidden on instances you mark as production.

### Options

Click the SuperNow icon in Chrome's toolbar to open Options. There you can:

- run a read-only check of what works on your instance
- turn parts of the palette on or off
- add your instances, table shortcuts, record number prefixes and link commands
- import or export `supernow-settings.json`, to share your settings with your team

## Keyboard shortcuts

| Action                          | Windows                    | Mac                     |
| ------------------------------- | -------------------------- | ----------------------- |
| Open or close the palette       | Ctrl+Shift+Space           | Option+Space            |
| Move through the results        | Up, Down                   | Up, Down                |
| Open in a new tab               | Enter                      | Return                  |
| Open in the current tab         | Ctrl+Enter                 | Cmd+Return              |
| Search inside a table           | Shortcut key, then Tab     | Shortcut key, then Tab  |
| Leave a table search            | Backspace in the empty box | Delete in the empty box |
| Search in the XML viewer        | Ctrl+F                     | Cmd+F                   |
| Close the palette or XML viewer | Esc                        | Esc                     |

To change the palette shortcut, open `chrome://extensions/shortcuts`.

## Troubleshooting

**Building**

- **"npm.ps1 cannot be loaded because running scripts is disabled":** you are in PowerShell. Use Command Prompt instead.
- **"node" or "npm" is not recognized, or "command not found":** install Node.js, then open a new terminal window.

**Adding it to Chrome**

- **"Manifest file is missing or unreadable":** you selected the wrong folder. Select `chrome-mv3` inside `dist`, not the `SuperNow` folder.
- **Load unpacked is not shown:** turn on **Developer mode** on `chrome://extensions`.
- **Developer mode cannot be turned on:** your organization manages this browser. Ask your IT team to allow it.
- **SuperNow disappeared from Chrome:** the `SuperNow` folder was moved, renamed or deleted. Put it back, or build it again and choose **Load unpacked**.

**Using it**

- **The shortcut does nothing:** reload the ServiceNow tab. Then open `chrome://extensions/shortcuts` and check that SuperNow has keys. On a Mac, another app may already use Option+Space.
- **"!" appears on the SuperNow icon:** the page is not a ServiceNow page. SuperNow works on addresses that end in `service-now.com`.
- **"Your ServiceNow session has expired":** log in to ServiceNow again, then retry.
- **A table shortcut is missing:** your role may not be able to read that table. **Run check** in Options says why.

If something still fails, [open an issue](https://github.com/neelkhamar/SuperNow/issues). In Options, choose **Run check**, then **Copy results**, and paste the results into it. They contain no session token, record data, user names or instance address.

## Privacy and permissions

- SuperNow sends requests only to your own ServiceNow instances. It has no server and no analytics.
- It never saves your session token or the contents of your records.
- Settings, table and menu names, check results, saved scripts and drafts stay in your Chrome profile. They are not encrypted, so never put a password in a script.
- It changes one thing on an instance through its own requests: the session timeout, and only after you confirm. **Clear cache** opens ServiceNow's own page, also after you confirm.

Chrome gives SuperNow these permissions:

- **Access to `*.service-now.com`:** to show the palette and tools, and to read data with your login.
- **`storage`:** to keep your settings, lists and saved scripts in this browser.
- **`scripting`:** to read the page's session token, and to start SuperNow in tabs that were already open.
- **`tabGroups`:** to group tabs by instance, when you turn that on.

## For developers

After `npm install`, run this once for the browser tests:

```sh
npx playwright install chromium
```

Then:

- `npm run dev` starts a development build that reloads as you edit.
- `npm run check` runs the format check, type check, lint, tests and build.
- `npm run format` formats every file.

More details:

- [CONTRIBUTING.md](CONTRIBUTING.md): how to set up, make a change, test on a real instance and release a version
- [CHANGELOG.md](CHANGELOG.md): what changed in each version
- [SECURITY.md](SECURITY.md): how to report a security problem
- [config/team-settings.example.json](config/team-settings.example.json): a sample team settings file
