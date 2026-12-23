import { Suspense, lazy, useRef } from "react";
import { CinematicLayout } from "@/components/cinematic/CinematicLayout";
import { useSEO } from "@/lib/useSEO";
import { SystemsAct } from "./acts/SystemsAct";
import { PRESS } from "@/lib/pressConfig";

const BiographyAct = lazy(() =>
  import("./acts/BiographyAct").then((m) => ({ default: m.BiographyAct })),
);
const TelemetryAct = lazy(() =>
  import("./acts/TelemetryAct").then((m) => ({ default: m.TelemetryAct })),
);
const CTAAct = lazy(() =>
  import("./acts/CTAAct").then((m) => ({ default: m.CTAAct })),
);

function ActFallback({ minHeight = "100vh" }: { minHeight?: string }) {
  return (
    <div
      aria-hidden
      className="w-full bg-[hsl(var(--brand-obsidian))]"
      style={{ minHeight }}
    />
  );
}

export function CinematicHome() {
  const shellRef = useRef<HTMLDivElement>(null);
  useSEO({
    title:
      "Max Doubin | Cybersecurity, Networking, Systems Infrastructure, and Leadership",
    description:
      "Max Doubin is a 10th-grade cybersecurity student at South Career and Technical Academy in Las Vegas, Nevada. His work spans enterprise networking, server infrastructure, competitive cybersecurity, percussion performance, and community leadership.",
    canonical: "https://maxdoubin.com/",
    ogType: "profile",
    schemaId: "home-schema",
    schema: {
      "@context": "https://schema.org",
      "@type": "Person",
      name: "Max Doubin",
      givenName: "Max",
      familyName: "Doubin",
      jobTitle: [
        "Cybersecurity Student",
        "Enterprise Networking Specialist",
        "Competitive Percussionist",
        "Community Leader",
      ],
      description:
        "10th-grade cybersecurity student at South Career and Technical Academy in Las Vegas, Nevada. Work spans networking, server infrastructure, cybersecurity competition, percussion, and community leadership.",
      url: "https://maxdoubin.com/",
      email: "mailto:max@maxdoubin.com",
      image: "https://maxdoubin.com/images/og-image.jpg",
      address: {
        "@type": "PostalAddress",
        addressLocality: "Las Vegas",
        addressRegion: "NV",
        addressCountry: "US",
      },
      affiliation: {
        "@type": "EducationalOrganization",
        name: "South Career and Technical Academy",
      },
      award: [
        "1st place · CCSD capture the flag tournament at CyberWeek@UNLV, 2026",
        "1st place · National Cyber League Fall 2026 Gymnasium (rank 1 of 6,518)",
        "Top 1% · National Cyber League Fall 2025 Individual Game",
        "South CTA ranked 3rd among U.S. high schools in the Fall 2026 Cyber Power Rankings",
        "3rd place among high school teams · National Cyber League Fall 2026 Team Game",
        "3rd place · Congressional App Challenge, Nevada's 3rd Congressional District, 2026",
        "South CTA ranked 7th among U.S. high schools in the Fall 2025 Cyber Power Rankings, with an all-freshman team",
        "First chair percussion · Nevada All-State Band, 2024",
        "Runner-up · Varsity Quiz Blue League finals on Vegas PBS, 2026",
        "Nevada All-State Band · 2023, 2024, and 2026",
        "Honor Band of Nevada · 2022, 2023, and 2024",
        "Pinecrest Conservatory Outstanding Percussionist Award · 2023 and 2024",
        "NJHS Outstanding Achievement Award scholarship · 2025",
        "Student of the Month · South CTA, October 2025",
      ],
      hasCredential: [
        ...[
          "Oracle Cloud Infrastructure Architect Associate (1Z0-1072-26)",
          "Oracle Multicloud Foundations Associate (1Z0-1144-26)",
          "Oracle Data Center Operations Foundations Associate (1Z0-3000)",
        ].map((name) => ({
          "@type": "EducationalOccupationalCredential",
          name,
          credentialCategory: "certification",
          recognizedBy: { "@type": "Organization", name: "Oracle" },
        })),
        {
          "@type": "EducationalOccupationalCredential",
          name: "cPanel & WHM System Administrator I (CWSA-1)",
          credentialCategory: "certification",
          recognizedBy: { "@type": "Organization", name: "cPanel" },
        },
        {
          "@type": "EducationalOccupationalCredential",
          name: "cPanel & WHM System Administrator II (CWSA-2)",
          credentialCategory: "certification",
          recognizedBy: { "@type": "Organization", name: "cPanel" },
        },
        ...[
          "Plesk Obsidian Associate",
          "Plesk Obsidian Professional",
          "Plesk Obsidian for Linux Expert",
          "Plesk Obsidian for Windows Expert",
        ].map((name) => ({
          "@type": "EducationalOccupationalCredential",
          name,
          credentialCategory: "certification",
          recognizedBy: { "@type": "Organization", name: "Plesk" },
        })),
        {
          "@type": "EducationalOccupationalCredential",
          name: "TOSA CyberCitizen",
          credentialCategory: "certification",
          recognizedBy: { "@type": "Organization", name: "Isograd" },
        },
        {
          "@type": "EducationalOccupationalCredential",
          name: "CompTIA Tech+ (FC0-U71)",
          credentialCategory: "certification",
        },
        {
          "@type": "EducationalOccupationalCredential",
          name: "Google Analytics Certification",
          credentialCategory: "certification",
          recognizedBy: { "@type": "Organization", name: "Google" },
        },
        {
          "@type": "EducationalOccupationalCredential",
          name: "Neo4j Certified Professional",
          credentialCategory: "certification",
          recognizedBy: { "@type": "Organization", name: "Neo4j" },
        },
        ...[
          "NSE 1 Certified in Cybersecurity",
          "NSE 2 Certified in Cybersecurity",
          "NSE 3 Certified in Cybersecurity",
          "FortiGate 7.6 Operator",
        ].map((name) => ({
          "@type": "EducationalOccupationalCredential",
          name: `Fortinet ${name}`,
          credentialCategory: "certificate",
          recognizedBy: { "@type": "Organization", name: "Fortinet" },
        })),
      ],
      memberOf: [
        {
          "@type": "Organization",
          name: "Cyber Club, South Career and Technical Academy",
        },
        {
          "@type": "Organization",
          name: "Music Club, South Career and Technical Academy",
        },
        {
          "@type": "Organization",
          name: "Saber Scholar Institute, South Career and Technical Academy",
        },
        {
          "@type": "Organization",
          name: "Interclub Council, South Career and Technical Academy",
        },
        {
          "@type": "Organization",
          name: "SkillsUSA, South Career and Technical Academy",
        },
        {
          "@type": "Organization",
          name: "City of Henderson Blue Ribbon Commission on Educational Excellence and Youth Opportunity",
        },
        {
          "@type": "Organization",
          name: "Youth Advisory Council, Nevada Office of Workforce Innovation (OWINN)",
        },
      ],
      // Topic coverage. Search engines and AI summarisers use knowsAbout to
      // decide what a person is an authority on, and the blog archive backs
      // every one of these with published writing.
      knowsAbout: [
        "Cybersecurity",
        "Capture the Flag competition",
        "Enterprise networking",
        "Network segmentation and VLANs",
        "Server infrastructure",
        "Dell PowerEdge servers",
        "Virtualization",
        "Storage systems",
        "Linux systems administration",
        "Data center operations",
        "Percussion performance",
        "Cybersecurity education",
      ],
      sameAs: [
        "https://github.com/MaxDoubin",
        "https://instagram.com/maxdoubin",
      ],
      subjectOf: {
        "@type": "NewsArticle",
        headline: PRESS.headline,
        url: PRESS.url,
        datePublished: PRESS.isoDate,
        author: { "@type": "Person", name: PRESS.author },
        publisher: { "@type": "Organization", name: PRESS.outlet },
      },
    },
  });
  return (
    /*
      The hero here is a rack in a dark room, drawn full bleed, with the
      page's own type composited over it. There is no light version of that
      short of a different hero, so the theme control applies from the next
      page on rather than turning this one gray on gray.
    */
    <CinematicLayout pinDark>
      <div ref={shellRef}>
        <SystemsAct />
        <Suspense fallback={<ActFallback minHeight="120vh" />}>
          <BiographyAct />
        </Suspense>
        <Suspense fallback={<ActFallback minHeight="80vh" />}>
          <TelemetryAct />
        </Suspense>
        <Suspense fallback={<ActFallback minHeight="60vh" />}>
          <CTAAct />
        </Suspense>
      </div>
    </CinematicLayout>
  );
}
