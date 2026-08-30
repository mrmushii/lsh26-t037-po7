"use client";

import { useState } from "react";
import { fmtMoney } from "@/lib/recon/decimal";
import { patternNode } from "@/lib/recon/provenance";
import type { Anchor, Pattern, TraceNode } from "@/lib/recon/types";

/**
 * Nested disclosure over the provenance tree.
 *
 * Pattern nodes arrive collapsed (expandAnchors = 0). The same fee is cited by
 * three separate branches, so expanding eagerly would show the accountant the
 * same evidence three times and triple the payload. Anchors are built on click.
 */
export function TraceTree({
  node,
  pattern,
  anchors,
  depth = 0,
  defaultOpen = 2,
}: {
  node: TraceNode;
  pattern: Pattern;
  anchors: Anchor[];
  depth?: number;
  defaultOpen?: number;
}) {
  const [open, setOpen] = useState(depth < defaultOpen);
  const [anchorKids, setAnchorKids] = useState<TraceNode[] | null>(null);

  const kids = node.children.length ? node.children : (anchorKids ?? []);
  const expandable = !!node.expandable;
  const hasKids = kids.length > 0 || expandable;

  const marker =
    node.kind === "root" ? "ROOT" : node.kind === "dead_end" ? "UNEXPLAINED" : null;

  function toggle() {
    if (expandable && anchorKids === null) {
      // Build the anchor evidence now that it has been asked for.
      const full = patternNode(pattern, node.expandable!.pattern, anchors, 6);
      setAnchorKids(full.children);
    }
    setOpen((v) => !v);
  }

  return (
    <li className="relative">
      <div
        className="flex items-start gap-2 py-[3px] pl-3 border-l border-rule-soft"
        style={{ marginLeft: depth ? 0 : undefined }}
      >
        {hasKids ? (
          <button
            type="button"
            onClick={toggle}
            aria-expanded={open}
            className="num mt-[1px] shrink-0 w-4 h-4 leading-none text-[10px] text-ink-2 border border-rule bg-surface hover:bg-accent-soft hover:border-accent"
          >
            {open ? "−" : "+"}
          </button>
        ) : (
          <span className="mt-[1px] shrink-0 w-4 h-4" aria-hidden />
        )}

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span
              className={`text-[13px] leading-5 ${
                node.kind === "dead_end"
                  ? "text-open font-semibold"
                  : node.kind === "pattern"
                    ? "text-accent font-semibold"
                    : "text-ink"
              }`}
            >
              {node.title}
            </span>
            {node.amount != null && (
              <span className="num text-[12px] font-medium">
                ৳{fmtMoney(node.amount)}
              </span>
            )}
            {marker && (
              <span
                className={`eyebrow text-[9px] px-1 py-[1px] ${
                  marker === "ROOT" ? "bg-sunk text-ink-3" : "bg-open text-white"
                }`}
              >
                {marker}
              </span>
            )}
          </div>
          {node.detail && (
            <p className="text-[12px] leading-[1.45] text-ink-2 max-w-[68ch]">{node.detail}</p>
          )}
          {node.evidence && Object.keys(node.evidence).length > 0 && (
            <dl className="mt-[2px] grid grid-cols-[auto_1fr] gap-x-3 gap-y-[1px]">
              {Object.entries(node.evidence).map(([k, v]) => (
                <div key={k} className="contents">
                  <dt className="num text-[11px] text-ink-3">{k}</dt>
                  <dd className="num text-[11px] text-ink-2 break-all">{String(v)}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      </div>

      {open && kids.length > 0 && (
        <ul className="ml-[10px]">
          {kids.map((c, i) => (
            <TraceTree
              key={i}
              node={c}
              pattern={pattern}
              anchors={anchors}
              depth={depth + 1}
              defaultOpen={defaultOpen}
            />
          ))}
        </ul>
      )}
    </li>
  );
}

export function TraceRoot(props: { node: TraceNode; pattern: Pattern; anchors: Anchor[] }) {
  return (
    <ul>
      <TraceTree {...props} />
    </ul>
  );
}
