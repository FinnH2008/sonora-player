import type { FormEvent } from 'react';
import { ChevronRightIcon } from '../../components/StudioIcons.js';
import { Button, FormAlert, Input } from '../../design-system/components.js';
import { PasswordField, StepFooter } from './SetupParts.js';

export interface AccountStepProps {
  username: string;
  password: string;
  setupToken: string;
  setupTokenRequired: boolean;
  revealed: boolean;
  /** Das Konto steht schon, der Schritt lässt sich nur noch ansehen. */
  createdUsername: string | null;
  isSubmitting: boolean;
  error: string | null;
  onChangeUsername: (value: string) => void;
  onChangePassword: (value: string) => void;
  onChangeSetupToken: (value: string) => void;
  onRevealedChange: (revealed: boolean) => void;
  onSuggestPassword: () => void;
  onBack: () => void;
  onSubmit: (event: FormEvent) => void;
}

export function AccountStep({
  username,
  password,
  setupToken,
  setupTokenRequired,
  revealed,
  createdUsername,
  isSubmitting,
  error,
  onChangeUsername,
  onChangePassword,
  onChangeSetupToken,
  onRevealedChange,
  onSuggestPassword,
  onBack,
  onSubmit,
}: AccountStepProps) {
  return (
    <form onSubmit={onSubmit} className="space-y-4" noValidate>
      {createdUsername ? (
        <p className="rounded-[18px] bg-[var(--st-fill)] p-4 text-[15px]">
          Dein Konto <strong>{createdUsername}</strong> ist angelegt.
        </p>
      ) : (
        <>
          <Input
            label="Benutzername"
            name="username"
            autoComplete="username"
            autoCapitalize="none"
            placeholder="admin"
            value={username}
            onChange={(event) => {
              onChangeUsername(event.target.value);
            }}
          />
          <PasswordField
            label="Passwort"
            value={password}
            onChange={onChangePassword}
            autoComplete="new-password"
            placeholder="Mindestens 8 Zeichen"
            showStrength
            revealed={revealed}
            onRevealedChange={onRevealedChange}
          />
          <button
            type="button"
            onClick={onSuggestPassword}
            className="sn-filter-pill"
          >
            Passwort vorschlagen
          </button>
          {setupTokenRequired ? (
            <Input
              label="Einrichtungs-Token"
              name="setupToken"
              autoCapitalize="none"
              autoComplete="off"
              placeholder="Steht im Startprotokoll des Servers"
              value={setupToken}
              onChange={(event) => {
                onChangeSetupToken(event.target.value);
              }}
            />
          ) : null}
        </>
      )}

      {error ? <FormAlert tone="danger" message={error} /> : null}

      <StepFooter onBack={onBack}>
        <Button type="submit" disabled={isSubmitting}>
          {isSubmitting ? 'Lege Konto an…' : 'Weiter'}
          {!isSubmitting ? (
            <ChevronRightIcon className="h-4 w-4 shrink-0" />
          ) : null}
        </Button>
      </StepFooter>
    </form>
  );
}
