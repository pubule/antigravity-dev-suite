#!/usr/bin/env node
const payload = {
  hookSpecificOutput: {
    hookEventName: "UserPromptSubmit",
    additionalContext:
      "DEVELOPMENT TASKS: When the user asks to implement, fix, build, add, refactor, debug, or modify code — ALWAYS invoke the /dev skill via Skill(dev) BEFORE doing anything else. Do not implement or edit files directly. Every development task is at minimum STANDARD (or COMPLEX)."
  }
};

process.stdout.write(JSON.stringify(payload) + "\n");
process.exit(0);
