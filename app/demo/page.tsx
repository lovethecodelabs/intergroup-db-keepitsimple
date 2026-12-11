import type { Metadata } from "next";
import Script from "next/script";
import { TIME_ZONE, withBase } from "@/lib/format";

export const metadata: Metadata = { title: "Demo" };

/**
 * The live feed (/meetings.json) in TSML UI, the meeting finder the public website uses, to see
 * changes the way visitors will. Meeting pages open at /demo#/<slug>.
 */
/**
 * Optional link for the Group ID on each meeting page, e.g. an Area group lookup:
 * GROUP_ID_LINK_PATTERN=https://example.org/group-lookup?id=%group_id%  (read at build time)
 */
const tsmlConfig = {
  ...(process.env.GROUP_ID_LINK_PATTERN ? { group_id_link_pattern: process.env.GROUP_ID_LINK_PATTERN } : {}),
};

export default function DemoPage() {
  return (
    <main className="w-full">
      <p className="bg-stone-100 px-4 py-2 text-center text-sm text-stone-600">
        Demo: TSML UI, as it will look on the public website.
      </p>
      <div id="tsml-ui" data-src={withBase("/meetings.json")} data-timezone={TIME_ZONE} />
      {/* TSML UI reads its settings from this global, so it has to be set before app.js runs. */}
      <Script id="tsml-ui-config" strategy="afterInteractive">
        {`
          var tsml_react_config = ${JSON.stringify(tsmlConfig).replace(/</g, "\\u003c")};
        `}
      </Script>
      <Script src="https://tsml-ui.code4recovery.org/app.js" strategy="afterInteractive" />
    </main>
  );
}
