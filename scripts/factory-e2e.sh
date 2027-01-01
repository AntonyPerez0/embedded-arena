#!/bin/sh
# Installs Playwright the way CI does (deploy.yml, "Install Chromium"), then runs the browser tests.
# Playwright is not one of the project's packages; --no-save keeps package.json and the lock file unchanged.
npm install --no-save "playwright@$(node -p "require('playwright-core/package.json').version")" &&
  npx playwright install chromium &&
  npm run test:e2e
