"use client";

import { useEffect } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Save, Volume2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  SettingInput,
  SettingSelect,
  SettingSlider,
  SettingSwitchCard,
} from "@/features/user-setting/components/ui/setting-form-controls";
import {
  POMODORO_NUMBER_FIELDS,
  POMODORO_SETTINGS_MESSAGES,
  POMODORO_SOUND_OPTIONS,
} from "../constants/pomodoro-settings";
import type { PomodoroConfig } from "../types/pomodoro";
import type { PomodoroConfigSyncStatus } from "../utils/pomodoro-config-sync";
import {
  fromPomodoroSettingsForm,
  pomodoroSettingsSchema,
  toPomodoroSettingsForm,
  type PomodoroSettingsFormValues,
} from "../utils/pomodoro-settings-validation";
import { useSettingsDraft } from "@/features/user-setting/hooks/use-settings-draft";
import { UserSettingTab } from "@/features/user-setting/types/settings.enums";
import { playPomodoroSound } from "../utils/sound";
import { Spinner } from "@/components/ui/spinner";

interface PomodoroSettingsFormProps {
  config: PomodoroConfig;
  syncStatus: PomodoroConfigSyncStatus;
  onSave: (config: PomodoroConfig) => Promise<PomodoroConfig>;
}

export function PomodoroSettingsForm({
  config,
  syncStatus,
  onSave,
}: PomodoroSettingsFormProps) {
  const {
    register,
    control,
    handleSubmit,
    reset,
    setError,
    clearErrors,
    formState: { errors, isSubmitting, isDirty },
  } = useForm<PomodoroSettingsFormValues>({
    resolver: zodResolver(pomodoroSettingsSchema),
    defaultValues: toPomodoroSettingsForm(config),
    mode: "onBlur",
  });
  const [soundEnabled, soundType, soundVolumePercent] = useWatch({
    control,
    name: ["soundEnabled", "soundType", "soundVolumePercent"],
  });
  const disabled = isSubmitting || syncStatus === "saving";

  // Refresh clean forms after loading or synchronization, without replacing drafts.
  useEffect(() => {
    if (!isDirty && !isSubmitting) reset(toPomodoroSettingsForm(config));
  }, [config, isDirty, isSubmitting, reset]);

  const saveDraft = async () => {
    let savedSuccessfully = false;
    await handleSubmit(async (values) => {
      clearErrors("root");
      try {
        const saved = await onSave(fromPomodoroSettingsForm(values));
        reset(toPomodoroSettingsForm(saved));
        toast.success(POMODORO_SETTINGS_MESSAGES.saved);
        savedSuccessfully = true;
      } catch {
        setError("root.server", {
          message: POMODORO_SETTINGS_MESSAGES.pending,
        });
      }
    })();

    return savedSuccessfully;
  };
  useSettingsDraft(UserSettingTab.POMODORO, {
    dirty: isDirty,
    pending: disabled,
    save: saveDraft,
    discard: () => reset(toPomodoroSettingsForm(config)),
  });

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void saveDraft();
      }}
      noValidate
      className="space-y-6"
    >
      <fieldset disabled={disabled} className="min-w-0 space-y-4">
        <legend className="mb-4 text-lg font-semibold text-foreground">
          Duration & goals
        </legend>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {POMODORO_NUMBER_FIELDS.map((field) => (
            <div key={field.name} className="min-w-0">
              <SettingInput
                label={field.label}
                description={
                  "description" in field ? field.description : undefined
                }
                type="number"
                min={field.min}
                max={field.max}
                step={1}
                {...register(field.name, { valueAsNumber: true })}
                error={errors[field.name]?.message}
              />
            </div>
          ))}
        </div>
      </fieldset>

      <fieldset
        disabled={disabled}
        className="min-w-0 space-y-4 border-t border-border pt-4"
      >
        <legend className="text-lg font-semibold text-foreground">
          Pomodoro alarm sound
        </legend>
        <Controller
          name="soundEnabled"
          control={control}
          render={({ field }) => (
            <SettingSwitchCard
              title="Pomodoro alarm chime"
              description="Play an in-browser chime when a Focus or Break session ends."
              checked={field.value}
              onCheckedChange={field.onChange}
              disabled={disabled}
            />
          )}
        />
        <div className="space-y-4">
          <div className="flex flex-col items-stretch gap-3 sm:flex-row sm:items-end">
            <Controller
              name="soundType"
              control={control}
              render={({ field }) => (
                <SettingSelect
                  label="Pomodoro alarm tone"
                  ariaLabel="Pomodoro alarm tone"
                  options={[...POMODORO_SOUND_OPTIONS]}
                  value={field.value}
                  onChange={field.onChange}
                  disabled={disabled || !soundEnabled}
                  className="min-w-0 flex-1"
                />
              )}
            />
            <Button
              type="button"
              variant="outline"
              disabled={
                disabled ||
                !soundEnabled ||
                !Number.isFinite(soundVolumePercent) ||
                soundVolumePercent < 0 ||
                soundVolumePercent > 100
              }
              onClick={() =>
                playPomodoroSound(soundType, soundVolumePercent / 100)
              }
              className="h-10 rounded-control"
            >
              <Volume2 aria-hidden="true" /> Preview alarm sound
            </Button>
          </div>
          <Controller
            name="soundVolumePercent"
            control={control}
            render={({ field }) => (
              <SettingSlider
                label="Alarm chime volume"
                unit="%"
                value={field.value}
                onChange={field.onChange}
                onBlur={field.onBlur}
                ref={field.ref}
                disabled={disabled || !soundEnabled}
                error={errors.soundVolumePercent?.message}
              />
            )}
          />
        </div>
      </fieldset>

      <fieldset
        disabled={disabled}
        className="min-w-0 space-y-4 border-t border-border pt-4"
      >
        <legend className="text-lg font-semibold text-foreground">
          Automation
        </legend>
        <Controller
          name="autoStartBreak"
          control={control}
          render={({ field }) => (
            <SettingSwitchCard
              title="Auto-start breaks"
              description="Automatically start a break when a focus session ends."
              checked={field.value}
              onCheckedChange={field.onChange}
              disabled={disabled}
            />
          )}
        />
        <Controller
          name="autoStartFocus"
          control={control}
          render={({ field }) => (
            <SettingSwitchCard
              title="Auto-start focus"
              description="Automatically start a focus session when a break ends."
              checked={field.value}
              onCheckedChange={field.onChange}
              disabled={disabled}
            />
          )}
        />
      </fieldset>
      {syncStatus === "error" && (
        <p role="alert" className="text-xs text-warning-content">
          {errors.root?.server?.message ?? POMODORO_SETTINGS_MESSAGES.pending}
        </p>
      )}
      <Button
        aria-busy={disabled || undefined}
        type="submit"
        disabled={disabled}
        className="flex h-11 w-full items-center justify-center gap-2 rounded-control bg-primary text-sm font-semibold text-primary-foreground transition hover:bg-primary"
      >
        {disabled ? <Spinner tone="inherit" /> : <Save className="h-4 w-4" />}
        {disabled ? "Saving settings..." : "Save settings"}
      </Button>
    </form>
  );
}
