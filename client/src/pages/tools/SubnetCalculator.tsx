/**
 * IPv4 subnet calculator page. The arithmetic is in
 * @/lib/toolkit/subnet-calculator, shared with the prefix boundary figure.
 */

import { Fragment, Suspense, lazy, useMemo, useState } from "react";
import { CopyButton } from "@/components/ui/copy-button";
import {
  calculate,
  classfulClass,
  classifyRange,
  formatCount,
  ipToString,
  parseInput,
  toBits,
} from "@/lib/toolkit/subnet-calculator";
import { ToolPanel, ToolResult, ToolShell } from "./ToolShell";

/** Switch for the draggable prefix boundary under the address field. */
const SHOW_PREFIX_BOUNDARY = true;

// Its own chunk, so the calculator opens without it and it costs the entry bundle nothing.
const SubnetBits = lazy(() =>
  import("@/components/diagrams/subnet-bits/SubnetBits").then((m) => ({ default: m.SubnetBits })),
);

/* ------------------------------------------------------------------ view */

function BitRow({ label, value, prefix }: { label: string; value: number; prefix: number }) {
  const bits = toBits(value);
  return (
    <div>
      <div className="font-mono-tight text-[0.625rem] uppercase tracking-[0.28em] text-[hsl(var(--brand-ash))]">
        {label}
      </div>
      <div className="mt-1.5 overflow-x-auto pb-1">
        <div className="flex w-max items-center font-mono-tight text-[0.6875rem] leading-none" aria-hidden="true">
          {Array.from({ length: 32 }, (_, i) => (
            <Fragment key={i}>
              {i === prefix ? (
                <span className="mx-[3px] inline-block h-4 w-[2px] shrink-0 rounded-full bg-[hsl(var(--brand-signal))]" />
              ) : null}
              <span
                className={
                  i < prefix
                    ? "px-[0.5px] text-[hsl(var(--brand-signal))]"
                    : "px-[0.5px] text-[hsl(var(--brand-ash))]"
                }
              >
                {bits[i]}
              </span>
              {(i + 1) % 8 === 0 && i !== 31 && i + 1 !== prefix ? (
                <span className="px-[3px] text-[hsl(var(--brand-iron))]">.</span>
              ) : null}
            </Fragment>
          ))}
          {prefix === 32 ? (
            <span className="ml-[3px] inline-block h-4 w-[2px] shrink-0 rounded-full bg-[hsl(var(--brand-signal))]" />
          ) : null}
        </div>
      </div>
      <p className="sr-only">
        {label} in binary: {bits.slice(0, prefix) || "(none)"} network bits, then{" "}
        {bits.slice(prefix) || "(none)"} host bits.
      </p>
    </div>
  );
}

export function SubnetCalculator() {
  const [raw, setRaw] = useState("192.168.10.55/26");
  const outcome = useMemo(() => parseInput(raw), [raw]);
  const result = outcome.kind === "ok" ? calculate(outcome.ip, outcome.prefix) : null;

  const range = result ? classifyRange(result.ip) : null;
  const klass = result ? classfulClass(result.ip) : null;

  const summary = result
    ? [
        `Address        ${ipToString(result.ip)}/${result.prefix}`,
        `Network        ${ipToString(result.network)}/${result.prefix}`,
        `Netmask        ${ipToString(result.mask)}`,
        `Wildcard       ${ipToString(result.wildcard)}`,
        `Broadcast      ${result.broadcast === null ? "none" : ipToString(result.broadcast)}`,
        `First host     ${ipToString(result.first)}`,
        `Last host      ${ipToString(result.last)}`,
        `Total          ${formatCount(result.total)}`,
        `Usable hosts   ${formatCount(result.usable)}`,
      ].join("\n")
    : "";

  const errorId = "subnet-input-message";

  return (
    <ToolShell
      slug="subnet-calculator"
    >
      <div className="space-y-6">
        <ToolPanel title="Address">
          <label
            htmlFor="subnet-input"
            className="block font-mono-tight text-sm text-[hsl(var(--brand-bone-dim))]"
          >
            IPv4 address with a prefix length or a dotted mask
          </label>
          <input
            id="subnet-input"
            type="text"
            value={raw}
            spellCheck={false}
            autoComplete="off"
            onChange={(event) => setRaw(event.target.value)}
            aria-invalid={outcome.kind === "error"}
            aria-describedby={outcome.kind === "error" || outcome.kind === "hint" ? errorId : undefined}
            placeholder="192.168.10.55/26"
            data-testid="input-subnet"
            className="mt-3 w-full rounded-lg border border-[hsl(var(--brand-iron))] bg-[hsl(var(--brand-obsidian)/0.6)] px-4 py-3 font-mono-tight text-sm text-[hsl(var(--brand-bone))] placeholder:text-[hsl(var(--brand-ash))] focus:border-[hsl(var(--brand-signal))] focus:outline-none"
          />

          {outcome.kind === "error" ? (
            <p
              id={errorId}
              role="alert"
              data-testid="text-subnet-error"
              className="mt-3 flex gap-2 font-mono-tight text-xs leading-relaxed text-[hsl(var(--brand-danger))]"
            >
              <span aria-hidden="true">✕</span>
              <span>{outcome.message}</span>
            </p>
          ) : null}
          {outcome.kind === "hint" ? (
            <p id={errorId} className="mt-3 font-mono-tight text-xs text-[hsl(var(--brand-ash))]">
              {outcome.message}
            </p>
          ) : null}

          <div className="mt-4 flex flex-wrap gap-2">
            {["192.168.10.55/26", "10.0.0.0/8", "172.16.5.9 255.255.240.0", "10.1.1.1/31", "8.8.8.8/32"].map(
              (example) => (
                <button
                  key={example}
                  type="button"
                  onClick={() => setRaw(example)}
                  className="inline-flex min-h-[28px] items-center rounded-full border border-[hsl(var(--brand-iron))] px-3 py-1 font-mono-tight text-[0.625rem] tracking-[0.12em] text-[hsl(var(--brand-ash))] transition-colors hover:border-[hsl(var(--brand-signal)/0.6)] hover:text-[hsl(var(--brand-bone))] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[hsl(var(--brand-signal))]"
                >
                  {example}
                </button>
              ),
            )}
          </div>
        </ToolPanel>

        {result ? (
          <>
            {SHOW_PREFIX_BOUNDARY ? (
              <ToolPanel title="Prefix boundary">
                <Suspense fallback={<div aria-hidden="true" className="min-h-[15rem]" />}>
                  <SubnetBits
                    ip={result.ip}
                    prefix={result.prefix}
                    onPrefixChange={(prefix) => setRaw(`${ipToString(result.ip)}/${prefix}`)}
                  />
                </Suspense>
              </ToolPanel>
            ) : null}

            <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
              <ToolPanel title="Range">
                <ToolResult
                  label="Network"
                  value={`${ipToString(result.network)}/${result.prefix}`}
                  testId="text-network"
                />
                <ToolResult
                  label="Broadcast"
                  value={result.broadcast === null ? "none" : ipToString(result.broadcast)}
                  testId="text-broadcast"
                />
                <ToolResult label="First usable" value={ipToString(result.first)} testId="text-first" />
                <ToolResult label="Last usable" value={ipToString(result.last)} testId="text-last" />
                <ToolResult label="Total addresses" value={formatCount(result.total)} />
                <ToolResult label="Usable hosts" value={formatCount(result.usable)} testId="text-usable" />
              </ToolPanel>

              <ToolPanel title="Mask">
                <ToolResult label="Prefix length" value={`/${result.prefix}`} />
                <ToolResult label="Subnet mask" value={ipToString(result.mask)} testId="text-mask" />
                <ToolResult label="Wildcard mask" value={ipToString(result.wildcard)} testId="text-wildcard" />
                <ToolResult label="Host bits" value={`${32 - result.prefix}`} />
                <ToolResult
                  label="Class"
                  value={klass ? `${klass.letter} · ${klass.detail}` : "-"}
                />
                <ToolResult
                  label="Scope"
                  value={range ? `${range.label} · ${range.cidr}` : "Public / globally routable"}
                  testId="text-scope"
                />
              </ToolPanel>
            </div>

            {result.note ? (
              <div className="rounded-2xl border border-[hsl(var(--brand-signal)/0.35)] bg-[hsl(var(--brand-signal)/0.06)] p-5">
                <div className="font-mono-tight text-[0.625rem] uppercase tracking-[0.28em] text-[hsl(var(--brand-signal))]">
                  Edge case
                </div>
                <p className="mt-2 font-mono-tight text-sm leading-relaxed text-[hsl(var(--brand-bone-dim))]">
                  {result.note}
                </p>
              </div>
            ) : null}

            <ToolPanel title="Bits">
              <div className="space-y-5">
                <BitRow label="Address" value={result.ip} prefix={result.prefix} />
                <BitRow label="Netmask" value={result.mask} prefix={result.prefix} />
                <BitRow label="Network address" value={result.network} prefix={result.prefix} />
              </div>
              <p className="mt-5 font-mono-tight text-xs leading-relaxed text-[hsl(var(--brand-ash))]">
                <span className="text-[hsl(var(--brand-signal))]">Lit bits</span> to the left of the
                marker are the network portion ({result.prefix}{" "}
                {result.prefix === 1 ? "bit" : "bits"}). Dim bits to the right are the host portion (
                {32 - result.prefix} {32 - result.prefix === 1 ? "bit" : "bits"}).
              </p>
            </ToolPanel>

            <div className="flex flex-wrap items-start gap-3">
              <CopyButton value={summary} testId="button-copy-summary">
                <span>Copy summary</span>
              </CopyButton>
              {range ? (
                <p className="font-mono-tight text-xs leading-relaxed text-[hsl(var(--brand-ash))]">
                  {ipToString(result.ip)} sits inside {range.cidr}, reserved as {range.label.toLowerCase()} by{" "}
                  {range.rfc}.
                </p>
              ) : null}
            </div>
          </>
        ) : null}
      </div>
    </ToolShell>
  );
}
