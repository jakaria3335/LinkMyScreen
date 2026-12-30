# Changelog

What changed in each version. Newest first. Version numbers follow [Semantic Versioning](https://semver.org),
and the layout follows [Keep a Changelog](https://keepachangelog.com).

The public code starts at 0.7.0.

## [Unreleased]

## [0.8.0] - 2026-12-30

### Added
- Two connection lights over the internet: one for your side and one for theirs, so you can see whose internet is slow

### Changed
- Much smoother scrolling when the window is smaller than the other screen, with less data and sharper text
- Auto quality may use up to 4 Mbit/s when a lot moves (1 before). A still screen uses as little as before
- A slow computer sends a smaller picture instead of a stuttering one

### Fixed
- Left and right clicks were swapped on a Windows PC set to a left-handed mouse

## [0.7.0] - 2026-12-27

### Added
- A menu with only what is needed: File, Edit, Window and Help
- About, with the version, Check for updates and help
- A copy button for the one-time password
- Exit in the Windows menu, to stop LinkMyScreen completely

### Changed
- Now open source under the AGPL-3.0 licence, created by Jakaria
- A tidier home screen that fits without scrolling
- The top of the window says when this computer is not online

### Security
- Wrong passwords typed by a stranger no longer lock out computers you saved
- Files received on Windows are marked as coming from the internet, so Windows checks them before they open
- File names that are special on Windows are made safe
- The control window can no longer give commands meant for the home window
- The problem log hides your user name

## [0.6.0] - 2026-12-22

### Added
- Works on networks that block a direct link: the encrypted picture then goes through our own LinkMyScreen server, by itself

### Fixed
- A clearer message when the other computer never starts sending its picture

## [0.5.1] - 2026-12-22

### Added
- Safe picture mode: after a crash, sharing starts again by itself without the graphics card
- Show problem log on the home screen, to find out what went wrong on a computer far away

### Fixed
- When sharing crashed on the other computer, it stayed on "Connecting..." forever without a picture
- Clear messages when the screen cannot be shown or the two computers cannot reach each other

## [0.5.0] - 2026-12-22

### Added
- Your own names for saved computers, with Rename
- Notice when a new version is ready, and one click to update
- Version number and Check for updates on the home screen

### Fixed
- The mouse no longer gets stuck when you minimize, close or drag LinkMyScreen on the other computer

## [0.4.0] - 2026-12-21

### Added
- Saved computers: connect again with no password and no Accept, after the other person allows it once
- List of saved computers with Remove, which also ends a running session
- Notification when a saved computer connects

### Fixed
- Only the text of the session bar drags it, so its buttons cannot lose clicks to dragging

## [0.3.2] - 2026-12-21

### Added
- Low data quality mode
- Connection light that shows why a session is slow, with speed and delay
- Smaller session bar
- Warning when Windows blocks a click or key

### Changed
- Much less data for still screens and typing: AV1 video, lower limits, and a picture no bigger than the viewer's window
- Mouse moves have their own channel and no longer wait behind lost data

### Fixed
- Windows no longer pauses the app when its window is covered, a likely cause of a frozen picture

## [0.3.1] - 2026-12-21

### Added
- Connect to another computer from inside the app

## [0.3.0] - 2026-12-21

### Added
- Connections over the internet, through a meeting point on Cloudflare
- Windows app

## [0.2.0]

### Added
- File transfer in both directions, limited to one folder

## [0.1.0]

### Added
- Mac app and Chrome page on the same Wi-Fi: screen, mouse, keyboard, ID, password and Accept
