const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const {
  createSourceLoader,
  repositoryRoot,
} = require("../../../../../tests/support/typescript.cjs");

const projectRoot = path.join(repositoryRoot, "frontend/web");
const load = createSourceLoader(projectRoot);

test("PomodoroSettingsForm renders alarm chime settings without browser desktop popup controls", () => {
  const { PomodoroSettingsForm } = load(
    "features/pomodoro/components/pomodoro-settings-form.tsx",
    {
      "@/features/user-setting/hooks/use-settings-draft": {
        useSettingsDraft: () => {},
      },
      "../utils/sound": {
        playPomodoroSound: () => {},
      },
    },
  );

  const html = renderToStaticMarkup(
    React.createElement(PomodoroSettingsForm, {
      config: {
        focusDuration: 25,
        shortBreak: 5,
        longBreak: 15,
        longBreakInterval: 4,
        dailyGoalPomodoros: 4,
        soundEnabled: true,
        soundType: "chime",
        soundVolume: 0.7,
        autoStartBreak: false,
        autoStartFocus: false,
      },
      syncStatus: "idle",
      onSave: async (cfg) => cfg,
    }),
  );

  assert.match(html, /Pomodoro alarm chime/);
  assert.match(html, /Pomodoro alarm tone/);
  assert.match(html, /Preview alarm sound/);
  assert.match(html, /Alarm chime volume/);
  assert.doesNotMatch(html, /Browser desktop popup/i);
  assert.doesNotMatch(html, /Test browser popup/i);
  assert.doesNotMatch(html, /Test notification/i);
});
