<p align="center">
  <img src="public/icon/128.png" width="80" height="80" alt="SuperNow icon">
</p>

# SuperNow

SuperNow is a Chrome extension that adds a command palette and developer tools to every ServiceNow page. Press one shortcut to jump to a table, record, script or page, without clicking through menus.

It uses the ServiceNow login you already have, so there is no extra account, password or API key. You see only what your ServiceNow roles allow.

> **Version 0.4.0.** Tested so far against a simulated ServiceNow instance only. After installing, use [Run check](#3-set-it-up-for-the-first-time) to see what works on yours.

## Contents

- [Features](#features)
- [Install](#install): [Windows](#install-on-windows), [Mac](#install-on-a-mac), [first-time setup](#3-set-it-up-for-the-first-time)
- [Update or remove](#update-or-remove)
- [Keyboard shortcuts](#keyboard-shortcuts)
- [Troubleshooting](#troubleshooting)
- [Privacy and permissions](#privacy-and-permissions)
- [For developers](#for-developers)

## Features

### Find and open things

| Feature                   | How to use it                                                                                                                                                |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Command palette**       | Press **Ctrl+Shift+Space** on Windows or **Option+Space** on a Mac, on any ServiceNow page. Press Esc to close it.                                           |
| **Table and page search** | Type part of a name, such as `incident` or `sys_properties`, then press Enter. The icons on a table row open its definition, form builder and configuration. |
| **Open by sys_id**        | Paste a sys_id and press Enter. SuperNow finds the record in any table you can read.                                                                         |
| **Open by record number** | Type a number such as `INC0010001` and press Enter. **Copy link** copies a formatted link to the record.                                                     |
| **Table shortcuts**       | Type a key such as `si` and press Tab, then type to search that table. Typing `si: ajax` and pressing Enter does the same in one go.                         |
| **Instance switcher**     | In Chrome's address bar type `hh`, a space, then an instance name: `hh dev1`. Add a table to open its list: `hh dev1 incident`.                              |
| **Tab groups**            | Turn on **Group tabs by instance** in Options. Each instance's tabs go in a named group: green for dev, yellow for test, red for production.                 |

These table shortcuts are included. You can change them or add your own in Options.

| Key   | Searches                  | Key   | Searches         |
| ----- | ------------------------- | ----- | ---------------- |
| `sp`  | System Properties         | `br`  | Business Rules   |
| `si`  | Script Includes           | `p`   | Plugins          |
| `csi` | UX Client Script Includes | `uib` | UI Builder Pages |
| `fs`  | Fix Scripts               | `db`  | Data Brokers     |

### Work with lists and records

| Feature                  | How to use it                                                                                                                                                  |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Encoded query filter** | On a list, open the palette and choose **Filter this list**. Edit or paste an encoded query, then press Enter. **Copy current query** copies the list's query. |
| **XML viewer**           | On a record form, open the palette and choose **View XML**. Search it, copy it, or click any 32-character id to open that record.                              |

### Work with code

| Feature                      | How to use it                                                                                                                                                                                                  |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Background script editor** | Choose **Background scripts** in the palette. You get a code editor with line numbers, named scripts, and a draft that survives a reload. SuperNow never runs a script: you press ServiceNow's own Run button. |
| **Code search**              | Type `code search` in the palette and press Enter. On the page that opens, type the text to find and press Enter.                                                                                              |
| **Diff editor**              | Choose **Diff editor** in the palette. Paste a script into each pane, or type a record's sys_id above a pane and press Enter. Nothing is saved.                                                                |

### Quick commands

The palette also has **Stats**, **Cancel my transactions**, **Clear cache** and **Extend instance timeout to 1 day**.

The last two affect everyone on the instance, so they always ask first. Extending the timeout needs the admin role, and is hidden on instances you mark as production.

### Options

Click the SuperNow icon in Chrome's toolbar to open Options. There you can:

- run a read-only check of what works on your instance
- turn parts of the palette on or off
- add your instances, table shortcuts, record number prefixes and link commands
- import or export the team settings file, `supernow-settings.json`

## Install

You need Google Chrome 120 or newer. To see your version, open `chrome://settings/help`.

### 1. Get the zip file

Get `supernow-0.4.0-chrome.zip` from the person who shares SuperNow with your team. To build it yourself, see [For developers](#for-developers).

### 2. Add it to Chrome

Chrome loads SuperNow from its folder every time it starts. Choose a place where the folder can stay, not Downloads or the Desktop.

#### Install on Windows

1. In File Explorer, right-click the zip file and choose **Extract All**.
2. Set the destination to a permanent folder, such as `C:\Users\<your name>\SuperNow`, then choose **Extract**.
3. Open that folder and check that `manifest.json` is directly inside it.
4. In Chrome, type `chrome://extensions` in the address bar and press Enter.
5. Turn on **Developer mode** in the top-right corner.
6. Choose **Load unpacked** in the top-left corner.
7. Select the `SuperNow` folder, then choose **Select Folder**.

SuperNow appears in the list, and its welcome page opens in a new tab.

#### Install on a Mac

1. In Finder, double-click the zip file to unzip it. Safari may have done this already when it downloaded the file.
2. Rename the new folder to `SuperNow` and move it to a permanent place, such as your home folder.
3. Open that folder and check that `manifest.json` is directly inside it.
4. In Chrome, type `chrome://extensions` in the address bar and press Return.
5. Turn on **Developer mode** in the top-right corner.
6. Choose **Load unpacked** in the top-left corner.
7. Select the `SuperNow` folder, then choose **Select** (or **Open**).

SuperNow appears in the list, and its welcome page opens in a new tab.

### 3. Set it up for the first time

1. On the welcome page, import `supernow-settings.json` if your team gave you one. If not, skip this step.
2. Check that the welcome page shows a keyboard shortcut. If it says there is none, choose **Change the shortcut** and set your own keys.
3. Pin the icon: choose the puzzle piece in Chrome's toolbar, then the pin beside SuperNow.
4. Reload any ServiceNow tabs that were already open.
5. Open your ServiceNow instance and log in.
6. Click the SuperNow icon, then choose **Run check**. It lists what works on your instance and changes nothing.
7. Go back to the ServiceNow tab and press **Ctrl+Shift+Space** on Windows or **Option+Space** on a Mac. The palette opens.

## Update or remove

**To update:**

1. Delete everything inside your `SuperNow` folder, but keep the folder itself.
2. Unzip the new version and move its files into that folder. `manifest.json` must again be directly inside.
3. Open `chrome://extensions` and press the reload icon on the SuperNow card.
4. Reload your open ServiceNow tabs.

Keep the folder's name and place the same. Chrome ties your settings and saved scripts to them.

**To remove:** open `chrome://extensions`, choose **Remove** on the SuperNow card, then delete the folder. This also deletes your settings and saved scripts. To keep the settings, choose **Export settings file** in Options first, and copy any scripts you need.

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

| Problem                                  | What to do                                                                                                                                                 |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "Manifest file is missing or unreadable" | You selected the wrong folder. Select the one with `manifest.json` directly inside it.                                                                     |
| **Load unpacked** is not shown           | Turn on **Developer mode** on `chrome://extensions`.                                                                                                       |
| **Developer mode** cannot be turned on   | Your organization manages this browser. Ask your IT team to allow it.                                                                                      |
| The shortcut does nothing                | Reload the ServiceNow tab. Then open `chrome://extensions/shortcuts` and check that SuperNow has keys. On a Mac, another app may already use Option+Space. |
| "!" appears on the SuperNow icon         | The page is not a ServiceNow page. SuperNow works on addresses that end in `service-now.com`.                                                              |
| "Your ServiceNow session has expired"    | Log in to ServiceNow again, then retry.                                                                                                                    |
| A table shortcut is missing              | Your role may not be able to read that table. **Run check** in Options says why.                                                                           |
| SuperNow disappeared from Chrome         | Its folder was moved, renamed or deleted. Put it back, or choose **Load unpacked** again.                                                                  |

If something still fails, choose **Run check**, then **Copy results** in Options, and send the results to the person who shares SuperNow with your team. They contain no session token, record data, user names or instance address.

## Privacy and permissions

- SuperNow sends requests only to your own ServiceNow instances. It has no server and no analytics.
- It never saves your session token or the contents of your records.
- Settings, table and menu names, check results, saved scripts and drafts stay in your Chrome profile. They are not encrypted, so never put a password in a script.
- It changes one thing on an instance through its own requests: the session timeout, and only after you confirm. **Clear cache** opens ServiceNow's own page, also after you confirm.

| Chrome permission             | Why SuperNow needs it                                                                 |
| ----------------------------- | ------------------------------------------------------------------------------------- |
| Access to `*.service-now.com` | To show the palette and tools, and to read data with your login                       |
| `storage`                     | To keep your settings, lists and saved scripts in this browser                        |
| `scripting`                   | To read the page's session token and to start SuperNow in tabs that were already open |
| `tabGroups`                   | To group tabs by instance, when you turn that on                                      |

## For developers

You need Node.js 22 or newer.

```sh
npm install
npx playwright install chromium   # once, for the browser tests
npm run format                    # format every file with Prettier
npm run check                     # format check, type check, lint, tests and build
npm run zip                       # the zip file to install
```

The zip is saved in `.output/`. That folder is hidden in Finder, so on a Mac run `open .output` to see it. On Windows, run `explorer .output`.

- [CONTRIBUTING.md](CONTRIBUTING.md): how to set up, make a change and release a version
- [CHANGELOG.md](CHANGELOG.md): what changed in each version
- [SECURITY.md](SECURITY.md): how to report a security problem
- [config/team-settings.example.json](config/team-settings.example.json): a sample team settings file
