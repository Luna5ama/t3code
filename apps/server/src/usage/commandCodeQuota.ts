import type { HttpQuotaAccount } from "@t3tools/contracts/providerUsageLimits";
import { clampPercent } from "@t3tools/provider-core/server/usageLimits";
import { COMMAND_CODE_API_URL } from "@t3tools/shared/usageLimits";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientError from "effect/http/HttpClientError";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

// Command Code does not document these routes. The shapes are what `/usage` in its CLI reads.
const Whoami = Schema.Struct({
  org: Schema.optional(Schema.NullOr(Schema.Struct({ id: Schema.String }))),
});
const UsageWindow = Schema.Struct({
  used: Schema.Number,
  cap: Schema.Number,
  resetAt: Schema.optional(Schema.NullOr(Schema.Number)),
});
const Credits = Schema.Struct({
  credits: Schema.Struct({ monthlyCredits: Schema.optional(Schema.NullOr(Schema.Number)) }),
  windowLimits: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        limited: Schema.optional(Schema.Boolean),
        fiveHour: Schema.optional(Schema.NullOr(UsageWindow)),
        weekly: Schema.optional(Schema.NullOr(UsageWindow)),
      }),
    ),
  ),
});
const Subscription = Schema.Struct({
  data: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        planId: Schema.optional(Schema.NullOr(Schema.String)),
        status: Schema.optional(Schema.NullOr(Schema.String)),
        currentPeriodEnd: Schema.optional(Schema.NullOr(Schema.String)),
      }),
    ),
  ),
});

// The API reports only what is left of the month, so the grant comes from this copy of the CLI's
// table. The longest matching prefix wins, as in the CLI.
const PLANS = [
  { id: "individual-provider", name: "Provider", monthlyCredits: 15 },
  { id: "individual-pro-v1", name: "Pro", monthlyCredits: 80 },
  { id: "individual-ultra", name: "Ultra", monthlyCredits: 300 },
  { id: "individual-goat", name: "GOAT", monthlyCredits: 70 },
  { id: "individual-pro", name: "Pro", monthlyCredits: 30 },
  { id: "individual-max", name: "Max", monthlyCredits: 150 },
  { id: "individual-go", name: "Go", monthlyCredits: 10 },
  { id: "teams-pro", name: "Teams Pro", monthlyCredits: 40 },
] as const;

export class CommandCodeQuotaError extends Schema.TaggedError<CommandCodeQuotaError>()(
  "CommandCodeQuotaError",
  { detail: Schema.String, cause: Schema.optional(Schema.Defect()) },
) {
  override get message() {
    return this.detail;
  }
}

const quotaError = (cause: unknown) => {
  const status =
    HttpClientError.isHttpClientError(cause) && cause.response ? cause.response.status : undefined;
  return new CommandCodeQuotaError({
    detail:
      status === 401 || status === 403
        ? "Command Code rejected the API key."
        : "Could not read limits from Command Code.",
    cause,
  });
};

// A window that has not started yet reports a reset of 0.
const isoTime = (value: number | string | null | undefined) =>
  !value ? undefined : Option.getOrUndefined(Option.map(DateTime.make(value), DateTime.formatIso));

/** Minutes in the calendar month that ends at this time. */
const monthBefore = (periodEnd: string | null | undefined) =>
  Option.getOrUndefined(
    Option.map(DateTime.make(periodEnd ?? ""), (end) =>
      Math.round(
        (end.epochMilliseconds - DateTime.subtract(end, { months: 1 }).epochMilliseconds) / 60_000,
      ),
    ),
  );

/** Reads the limits of the account an API key belongs to. The key only ever goes to Command Code. */
export const readCommandCodeQuota = Effect.fn("readCommandCodeQuota")(
  function* (http: HttpClient.HttpClient, apiKey: string) {
    const get = <A, I>(
      path: string,
      schema: Schema.Codec<A, I>,
      orgId?: string,
    ): Effect.Effect<A, HttpClientError.HttpClientError | Schema.SchemaError> =>
      http
        .execute(
          HttpClientRequest.get(`${COMMAND_CODE_API_URL}${path}`).pipe(
            HttpClientRequest.setUrlParams(orgId === undefined ? {} : { orgId }),
            HttpClientRequest.acceptJson,
            HttpClientRequest.bearerToken(apiKey),
          ),
        )
        .pipe(
          Effect.flatMap(HttpClientResponse.filterStatusOk),
          Effect.flatMap(HttpClientResponse.schemaBodyJson(schema)),
          Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
        );
    const orgId = (yield* get("/v1/whoami", Whoami)).org?.id;
    const [{ credits, windowLimits }, subscription] = yield* Effect.all(
      [
        get("/v1/billing/credits", Credits, orgId),
        // It only adds the plan name and the monthly window.
        get("/v1/billing/subscriptions", Subscription, orgId).pipe(
          Effect.map(({ data }) => data),
          Effect.orElseSucceed(() => undefined),
        ),
      ],
      { concurrency: 2 },
    );
    const planId = subscription?.planId?.toLowerCase().replaceAll("_", "-");
    const plan = PLANS.find(({ id }) => planId?.startsWith(id));
    const windows: Array<(typeof HttpQuotaAccount.Type)["windows"][number]> = [];
    const addWindow = (
      window: Pick<(typeof windows)[number], "id" | "kind" | "label" | "windowDurationMins">,
      used: number,
      cap: number,
      reset: number | string | null | undefined,
    ) => {
      if (cap <= 0) return;
      const resetsAt = isoTime(reset);
      windows.push({
        ...window,
        usedPercent: clampPercent((used / cap) * 100),
        ...(resetsAt === undefined ? {} : { resetsAt }),
      });
    };
    if (windowLimits?.limited) {
      const { fiveHour, weekly } = windowLimits;
      if (fiveHour) {
        addWindow(
          { id: "five_hour", kind: "session", label: "Session", windowDurationMins: 5 * 60 },
          fiveHour.used,
          fiveHour.cap,
          fiveHour.resetAt,
        );
      }
      if (weekly) {
        addWindow(
          { id: "weekly", kind: "weekly", label: "Weekly", windowDurationMins: 7 * 24 * 60 },
          weekly.used,
          weekly.cap,
          weekly.resetAt,
        );
      }
    }
    if (plan && subscription?.status === "active" && typeof credits.monthlyCredits === "number") {
      const left = Math.max(0, credits.monthlyCredits);
      const granted = Math.max(plan.monthlyCredits, left);
      addWindow(
        {
          id: "monthly",
          kind: "monthly",
          label: "Monthly",
          windowDurationMins: monthBefore(subscription.currentPeriodEnd),
        },
        granted - left,
        granted,
        subscription.currentPeriodEnd,
      );
    }
    if (windows.length === 0) {
      return yield* new CommandCodeQuotaError({
        detail: "Command Code reports no limits for this account.",
      });
    }
    return {
      id: "command-code",
      label: plan ? `Command Code ${plan.name}` : "Command Code",
      windows,
    };
  },
  Effect.timeout("10 seconds"),
  Effect.mapError((error) => (error._tag === "CommandCodeQuotaError" ? error : quotaError(error))),
);
