# Installation

## Prerequisites

You must have these items before you start:

- Node 22 or later
- The Railway CLI
- Two things from Chris: a Railway project token for the existing dev environment, and the dev Clerk publishable key (`pk_test_…`)

### Node

The minimum version is Node 22. You can use a later version.

We recommend nvm to install and manage Node. Install nvm:

```bash
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.1/install.sh | bash
```

Close the terminal and open a new terminal. Then go to the root of the repository and install Node:

```bash
nvm install
nvm use
```

These commands read the version from `.nvmrc`.

### Railway CLI

Install the Railway CLI with npm:

```bash
npm install -g @railway/cli
```

Make sure that the CLI is installed:

```bash
railway --version
```

### Railway token

Ask Chris for the project token. It belongs to the Railway project that already exists, environment `dev`.

Add the token to your shell profile (`~/.bashrc` or `~/.zshrc`):

```bash
export RAILWAY_TOKEN=<the-token-you-receive>
```

Close the terminal and open a new terminal.

The development API URL will be sent to you.

## First-time setup

Install the packages and copy the environment file:

```bash
npm install
cp apps/web/.env.example apps/web/.env.local
```

In `apps/web/.env.local`, set these variables:

- `VITE_API_URL`: the development API URL sent to you, including `https://`, with no `/` at the end. Fill this in on your machine. Do not write the URL into the docs.
- `VITE_CLERK_PUBLISHABLE_KEY`: the `pk_test_` key from Chris. The example value `pk_test_replace_me` means the key is still missing.

If the dev server is already running, stop it and start it again after you change this file. Vite reads the file only at startup.

## Start the web app

```bash
npm run dev -w @ad/web
```

The web app runs on http://localhost:5173. It uses the development API.

Sign up or sign in at http://localhost:5173/sign-in with any email. Use a password or Google.

An account is not in a workspace until someone adds that email. Until then, signing in does not open a workspace.

## Alternatively

Chris, or someone else, may give you a test admin account. Sign in at the same page with that email and password. That account is already on the platform.

# Development

## Feature

If your change affects the API or the database, deploy the change to api-dev:

```bash
apps/api/scripts/deploy-dev.sh
```

Then restart the local web server and test the change.

## CI gates

Do these commands before you push. CI does the same commands.

```bash
npm run lint
npm run format:check
npm run typecheck
npm run build
npm run test
```

## Open a PR

Request a review from Copilot.
