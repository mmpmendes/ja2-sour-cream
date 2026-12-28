# JA2 Stracciatella

[![GitHub CI](https://img.shields.io/github/actions/workflow/status/ja2-stracciatella/ja2-stracciatella/github-ci.yml?branch=master&label=GitHub%20CI&logo=github)](https://github.com/ja2-stracciatella/ja2-stracciatella/actions?query=workflow%3A%22GitHub+CI%22)
[![AppVeyor](https://img.shields.io/appveyor/ci/ja2-stracciatella/ja2-stracciatella/master.svg?style=flat-square&logo=appveyor&label=AppVeyor)](https://ci.appveyor.com/project/ja2-stracciatella/ja2-stracciatella)
[![Coverity Scan](https://img.shields.io/coverity/scan/8431.svg?style=flat-square&label=Coverity%20Scan)](https://scan.coverity.com/projects/ja2-stracciatella-ja2-stracciatella)
[![Current Release](https://img.shields.io/github/downloads/ja2-stracciatella/ja2-stracciatella/v0.22.1/total)](https://github.com/ja2-stracciatella/ja2-stracciatella/releases/tag/v0.22.1)

JA2 Stracciatella ports the classic 1999 PC tactical game [*Jagged Alliance 2*](https://en.wikipedia.org/wiki/Jagged_Alliance_2) to a wider range of platforms while improving stability, fixing bugs and providing a mod development platform.

We are a community-driven open source project that welcomes all. We have a few maintainers who keep the big picture in mind, and a long list of contributors. The project is hosted on [GitHub](https://github.com/ja2-stracciatella/ja2-stracciatella) where it can be forked, customized, extended, and collaboratively developed.

You are invited to join us and [contribute](CONTRIBUTING.md)!

[Official Homepage](https://ja2-stracciatella.github.io)

[Discord - #ja2-stracciatella](https://discord.com/invite/GqrVZUM)


## Sour Cream — modernizing the original campaign

**Sour Cream** is a fork of JA2 Stracciatella focused on bringing the original
Jagged Alliance 2 campaign to modern platforms, while retaining the original
game's rules, assets and tactical gameplay. It is not a replacement for the
original game: you must provide your own legitimately obtained game data.

### Platforms and branches

| Branch | Focus | Status |
| --- | --- | --- |
| [master](https://github.com/mmpmendes/ja2-sour-cream/tree/master) | Upstream-aligned native game | Stable foundation |
| [android-enhancement](https://github.com/mmpmendes/ja2-sour-cream/tree/android-enhancement) | Android launcher and gameplay controls, optional private save sync | Android work |
| [web-enhancement](https://github.com/mmpmendes/ja2-sour-cream/tree/web-enhancement) | WebAssembly engine, browser launcher and private self-hosted game/save service | Tested single-player baseline |
| [experimental/sc13-coop-native](https://github.com/mmpmendes/ja2-sour-cream/tree/experimental/sc13-coop-native) | Original engine changes for cooperative multiplayer | Experimental snapshot |
| [experimental/sc13-coop-server](https://github.com/mmpmendes/ja2-sour-cream/tree/experimental/sc13-coop-server) | Cooperative server, session coordination and browser prototype | Experimental snapshot |

The Web launcher supports an authenticated, self-hosted deployment, browser
game-data caching, portable saves, independent interface language selection
(including European Portuguese), and account/device management. Android and
Web save synchronization use the private service rather than making game
saves public. See the installation and development documentation below.

### Cooperative multiplayer — work in progress

The goal is to play the **same original campaign** together, with an independent
screen, camera, IMP and controlled mercenaries for each player. The server is
authoritative for shared campaign time, ownership, recruitment, economy and
combat ordering. A fixed group can save, pause and reconnect; combat is
serialized while peaceful exploration is intended to support distinct sectors.
The design initially targets two players and is intended to scale after the
two-player acceptance tests pass.

The experimental snapshots contain prototype engine/server code and isolated
QA fixtures, not a finished multiplayer release. Native peaceful-sector
movement, local checkpoints, and limited map/actor/NPC reconciliation have
been demonstrated in disposable tests; the combined multiplayer campaign and
complete playthrough are **not yet validated**. Do not deploy the experimental
branches over a production server or use personal campaign saves for testing.
Feature flags and QA-only commands are not supported public gameplay APIs.

### Getting started

- **Native PC:** follow [the original build instructions](COMPILATION.md) and
  [upstream game setup](#how-to-start-the-game).
- **Browser/self-hosted:** use the web-enhancement branch and
  [the Portuguese installation guide](deploy/selfhost/INSTALL-PT.md).
- **Android:** use the android-enhancement branch and
  [Android build and device testing](docs/ANDROID_BUILD_AND_DEVICE_TEST.md).
- **Development:** see [local development](docs/LOCAL_DEVELOPMENT.md).
  The public experimental branches are snapshots for safekeeping and review,
  not releases; do not assume all checks have passed for their current state.

### Security, data and contributions

Keep original proprietary game data, personal save files and credentials
outside the repository and Docker image. Use only disposable test state
for experimental multiplayer. Report security issues responsibly; do not post
credentials, server details, or private save files in public issues.

Sour Cream builds on the work of the JA2 Stracciatella community. The upstream
credits, original setup instructions and license information below remain
applicable. See [CONTRIBUTING.md](CONTRIBUTING.md) and the original source-code
license before contributing or redistributing.

## Sour Cream private Web server

On the `web-enhancement` branch, Docker Compose can build the browser engine
and private save server directly from source. Configure your own original game
files and owner password using [the installation guide (PT)](deploy/selfhost/INSTALL-PT.md),
then run `docker compose build && docker compose up -d` from the repository root.
The original game data and credentials stay outside the build.

## How to start the game

1. Install *Jagged Alliance 2* on your computer. Data files from the original game will be used by JA2 Stracciatella.

2. [Download JA2-Stracciatella](http://ja2-stracciatella.github.io/download/) or manually [compile](COMPILATION.md) it from the cloned git repository.

### With the optional launcher

3. Start the launcher and use it to configure the game. It will automatically create the configuration file.

4. Set “JA2 Data Directory” to point to the directory where the original game was installed during step 1. You can manually enter the directory or use the “...” button to browse your computer.

5. If you haven't installed the English version of the original game, you have to select the correct “Game Version” i.e. localization. Note that the game supports two different Russian localizations: RUSSIAN for the “BUKA Agonia Vlasty” release and RUSSIAN_GOLD for the “Gold” release.

### Without the optional launcher

3. Start the game the first time. It will create the configuration file `%USERPROFILE%\Documents\JA2\ja2.json` on Windows or `~/.ja2/ja2.json` on Unix-like systems.

4. Edit the configuration file and set parameter game_dir to point to the directory where the original game was installed during step 1. For example, `D:\games\ja2\` (on Windows) or `/home/user/games/ja2-installed` (on Linux).

5. If you installed not the English version of the original game, but one of the localized varieties (e.g. French or Russian), you need to start `ja2.exe` with parameter telling which version of the game you are using. For example: `ja2.exe -resversion FRENCH`

Supported localizations are DUTCH, ENGLISH, FRENCH, GERMAN, ITALIAN, POLISH, RUSSIAN, RUSSIAN_GOLD. Use RUSSIAN for the “BUKA Agonia Vlasty” release and RUSSIAN_GOLD for the “Gold” release.

If you downloaded a precompiled version of JA2 Stracciatella, the archive may contain a set of bat files for all supported localizations.

Run `ja2.exe -help` for list of available options.

## History of the Project

We are continuing the venerable JA2 Stracciatella project, started by Tron in 2006.

He did an amazing job of cleaning up the JA2 sources and making them portable. The work was massive - there are over *7000 commits* in the original [svn repository](svn://tron.homeunix.org/ja2/trunk).

Though the [original project homepage](http://tron.homeunix.org/ja2)
is no longer available, some history can be found in the [JA2-Stracciatella
Q&A](https://thepit.ja-galaxy-forum.com/index.php?t=msg&th=13222) thread on The Bear's Pit forums, or on the
[Wayback Machine](https://web.archive.org/web/20140204204243/http://tron.homeunix.org/ja2).

More history available on the [Stracciatella project homepage](https://ja2-stracciatella.github.io/history).

## License

Unless specified explicitly in the commit message, all changes since `commit 8287b98`
are released to the public domain. All libraries in `dependencies/lib-*` have their own licenses.

It is not known under which license Tron released his changes. All we know, the source codes were publicly available in his svn repository.

The original Jagged Alliance source code was released by Strategy First Inc. in 2004 under the Source Code License Agreement ("SFI-SCLA"). You can find the license in file *SFI Source Code license agreement.txt*.
