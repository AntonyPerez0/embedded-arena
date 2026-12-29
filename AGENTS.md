# Working in this repo

This repo uses a software factory. One loop turns a task into one verified commit on `main`. `factory --help` lists the commands. `factory doctor` says what is enforced here. If the command is not found, run `scripts/factory` in the folder of the software-factory plugin by its path.

## Land a change

1. Work on a branch or a detached commit. Never move `main` yourself. Only the merge queue moves it.
2. Commit one finished change. Run `factory gate` on it and fix what is red.
3. Run `factory review HEAD`. Two other models review the exact commit. Fix what their scripts reproduce.
4. Run `factory submit HEAD --title "type(scope): subject"`.

`factory.toml` defines the gate. If a check is wrong, change the check as its own task. Do not weaken it to land something else.

## Decide

- Put a rule in a type, a lint, or a test when one can hold it. Put only judgment in a skill.
- When someone corrects you, run `factory friction "what was wrong" --key short-name`.
- Do not report that something works unless you ran it. Say what you did not check.
- Choose for yourself when the choice can be undone, and say what you chose. Ask before you do something that cannot be undone.

Skills are in `.agents/skills`. The standing roles are in `.agents/projects`.

# Project

Read `docs/SPEC.md` for what the product must be, `docs/ARCHITECTURE.md` for how it is built and its rules, and `docs/CURRICULUM.md` for the course, before you plan or change anything. Run `npm ci` first in a fresh checkout.

Before you say that a change is finished, commit it in your checkout and run the whole gate on it, also when you were told that committing is not needed: `ls -d ~/.claude/plugins/synced/*/software-factory/scripts/factory` finds the command, and `sh <that path> gate` runs it. It plants the same small bugs that the merge queue will plant. One that your tests miss sends the whole change back, however good it is, so add the test that catches it.
