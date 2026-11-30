import {
  isManagedDriverAllowed,
  isRuntimeModeAbove,
  type EnvironmentId,
  type ManagedPolicySummary,
  type ProviderDriverKind,
  type RuntimeMode,
} from "@t3tools/contracts";
import { msg } from "gt-react";

import { m, type MessageResolver } from "../i18n/messages";

import { useServerConfigs } from "./entities";
import { usePrimaryEnvironmentId } from "./environments";

/** The policy an environment's administrator applies, or undefined when it is unmanaged. */
export function useManagedPolicy(
  environmentId: EnvironmentId | null | undefined,
): ManagedPolicySummary | undefined {
  const serverConfigs = useServerConfigs();
  return environmentId == null ? undefined : serverConfigs.get(environmentId)?.managedPolicy;
}

export function usePrimaryManagedPolicy(): ManagedPolicySummary | undefined {
  return useManagedPolicy(usePrimaryEnvironmentId());
}

/**
 * Why a control acting on several environments is unavailable: the first denial any target's
 * policy gives, since one refusing target refuses the whole action.
 */
export function firstManagedDenial(
  policies: Iterable<ManagedPolicySummary | undefined>,
  deny: (policy: ManagedPolicySummary | undefined) => string | undefined,
): string | undefined {
  for (const policy of policies) {
    const denial = deny(policy);
    if (denial !== undefined) return denial;
  }
  return undefined;
}

/**
 * What a provider the policy forbids says in place of the controls that would turn it on, or
 * undefined when it may run.
 */
export function providerUnavailableLine(
  policy: ManagedPolicySummary | undefined,
  driver: ProviderDriverKind,
  resolve: MessageResolver = m,
): string | undefined {
  if (policy === undefined || isManagedDriverAllowed(policy, driver)) return undefined;
  return resolve(msg("Not allowed by {organization}", { organization: policy.organization }));
}

/** What a mode above the policy's ceiling reads where it is offered, or undefined when allowed. */
export function runtimeModeUnavailableLine(
  policy: ManagedPolicySummary | undefined,
  mode: RuntimeMode,
  resolve: MessageResolver = m,
): string | undefined {
  return policy !== undefined && isRuntimeModeAbove(mode, policy.limits?.maxRuntimeMode)
    ? resolve(msg("Not allowed by {organization}", { organization: policy.organization }))
    : undefined;
}

/** Why a thread already in a mode above the ceiling cannot send, the mode named by `label`. */
export function runtimeModeRefusal(
  policy: ManagedPolicySummary | undefined,
  mode: RuntimeMode,
  label: string,
  resolve: MessageResolver = m,
): string | undefined {
  return policy !== undefined && isRuntimeModeAbove(mode, policy.limits?.maxRuntimeMode)
    ? resolve(
        msg("{mode} is not allowed by {organization}.", {
          mode: label,
          organization: policy.organization,
        }),
      )
    : undefined;
}

/**
 * Why webhook tasks are unavailable, or undefined when the policy allows them. Awake keeps
 * webhooks out of every box (FDD-0053 §6.5), so in its build, named by `awakeApp`, the lock is
 * Awake's own rather than the organization's.
 */
export function webhookTasksUnavailableLine(
  policy: ManagedPolicySummary | undefined,
  awakeApp: string | undefined,
  resolve: MessageResolver = m,
): string | undefined {
  if (policy === undefined || policy.limits?.webhookTasks !== false) return undefined;
  return awakeApp !== undefined
    ? resolve(msg("Webhook tasks are not available in {app}.", { app: awakeApp }))
    : resolve(
        msg("Webhook tasks are not allowed by {organization}.", {
          organization: policy.organization,
        }),
      );
}

/** What usage-data notices say when the policy turns product analytics off. */
export function managedTelemetryOffMessage(
  policy: ManagedPolicySummary | undefined,
  resolve: MessageResolver = m,
): string | undefined {
  return policy?.limits?.telemetry === false
    ? resolve(
        msg("{organization} turned off anonymous usage data.", {
          organization: policy.organization,
        }),
      )
    : undefined;
}

export interface ManagedInstanceLocks {
  /** Keys inside the instance's `config` users cannot change. */
  readonly configKeys: ReadonlySet<string>;
  /** Environment variables users cannot edit, rename, or remove. */
  readonly environmentNames: ReadonlySet<string>;
  /** Under a runtime-mode ceiling every variable is the administrator's, not only named ones. */
  readonly wholeEnvironment: boolean;
  readonly reason: string;
}

/** What the policy pins on instances of `driver`, or undefined when nothing is. */
export function managedInstanceLocks(
  policy: ManagedPolicySummary | undefined,
  driver: ProviderDriverKind,
  resolve: MessageResolver = m,
): ManagedInstanceLocks | undefined {
  const paths = policy?.limits?.providers?.lockedInstanceFields?.[driver];
  if (policy === undefined || paths === undefined || paths.length === 0) return undefined;
  const fieldsUnder = (prefix: string) =>
    new Set(paths.flatMap((path) => (path.startsWith(prefix) ? [path.slice(prefix.length)] : [])));
  return {
    configKeys: fieldsUnder("config."),
    environmentNames: fieldsUnder("environment."),
    wholeEnvironment: paths.includes("environment"),
    reason: resolve(msg("Managed by {organization}.", { organization: policy.organization })),
  };
}
