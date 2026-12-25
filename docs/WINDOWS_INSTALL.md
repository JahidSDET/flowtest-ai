# Install FlowTest QA on Windows

A step-by-step guide for a Windows laptop. About 15 minutes, most of it waiting for downloads. You do not need to download the code from GitHub yourself.

> This guide follows the same install that works on Linux and that has been run on one Windows laptop with Docker Desktop and Git Bash. It has not yet been run on a brand-new, empty Windows machine, so if a step does not match what you see, please [open an issue](https://github.com/jahidsdet/flowtest-ai/issues).

You need about 4 GB of free memory and 20 GB of free disk space, and a good internet connection (the first download is large).

## 1. Install Docker Desktop

1. Download [Docker Desktop](https://www.docker.com/products/docker-desktop/) and install it with the normal options. It is free for personal use.
2. Restart Windows if it asks.
3. Open **Docker Desktop** from the Start menu and wait until the bottom left says the engine is running. Leave it open.

## 2. Install Git for Windows

Download [Git for Windows](https://git-scm.com/download/win) and install it with the normal options. This gives you **Git Bash**, the window where you paste the command.

## 3. Paste the install command

Open **Git Bash** from the Start menu, paste this line and press Enter:

```bash
curl -fsSL https://raw.githubusercontent.com/jahidsdet/flowtest-ai/main/deploy/install/quick-install.sh | bash -s -- --host localhost --no-cron
```

![Git Bash with the install command pasted](images/win-git-bash-command.png)

It downloads the install files into a folder named `flowtest` in your user folder, creates new secret keys and starts everything. Wait until it says **FlowTest is running**. `--no-cron` turns off the nightly backup, which you do not need for a trial.

## 4. Open FlowTest QA

Open [http://localhost](http://localhost) in your browser and create your first account. It becomes the Owner. Say yes to the sample project.

In Docker Desktop, under **Containers**, a group named `flowtest` is now running:

![Docker Desktop showing the flowtest containers running](images/win-docker-running.png)

Then follow the [first-test guide](FIRST_TEST.md).

## After the install

Start FlowTest QA again later (for example after restarting the laptop), if it is not already running: open Docker Desktop, press the play button next to `flowtest`, or paste this in Git Bash:

```bash
cd ~/flowtest && docker compose up -d
```

Update to the newest version:

```bash
cd ~/flowtest && docker compose pull && docker compose up -d
```

See what is running, or what went wrong:

```bash
cd ~/flowtest && docker compose ps
cd ~/flowtest && docker compose logs --tail 50
```

## If something goes wrong

- **"Docker is not installed" or "not running".** Open Docker Desktop and wait until it says it is running, then paste the command again.
- **"FlowTest is already set up in ... (its .env file exists)".** Nothing was changed and your secrets are safe. This also happens if an earlier install stopped halfway (for example the download was interrupted). Finish it with: `cd ~/flowtest && docker compose pull && docker compose up -d && docker compose ps`. When every line says `running` or `healthy`, open http://localhost. Never delete the `flowtest` folder on an install you want to keep.
- **The download stops or is very slow.** Run the same command again after a moment, or the `docker compose pull` line above. Finished parts are kept.
- **Port 80 is taken** (another program uses it). Add `--http-port 8080` to the install command, then open http://localhost:8080.
- **The page does not open.** Wait a minute after the command finishes, then run `docker compose ps` as above and check every line says `running` or `healthy`.

Prefer a Linux-style window? You can use WSL2 instead of Git Bash; the same command works there.
