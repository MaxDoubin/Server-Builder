/**
 * Content for the /now page.
 *
 * A now page is a snapshot of what one person is focused on at this moment,
 * not an archive. It goes stale by design, so everything the page renders
 * lives here: updating it next month is an edit to this one file and nothing
 * else. Change `lastUpdated` and `period` at the same time, because the page
 * prints both and a stale date is worse than no date.
 *
 * Every seeded item below is traceable to siteConfig or to something in this
 * repository (a published Field Notes post, a shipped page). If a focus
 * changes, replace the item rather than adding hedging text to it.
 */

export interface NowItem {
  title: string;
  detail: string;
  /** Internal route ("/blog/...") or absolute URL. Optional. */
  href?: string;
  /** True for an off-site link, so the page adds rel and a target. */
  external?: boolean;
}

export interface NowSection {
  /** Anchor id and React key. */
  id: string;
  /** Small eyebrow label above the section heading. */
  label: string;
  heading: string;
  /** One sentence under the heading. Optional. */
  summary?: string;
  items: NowItem[];
}

export interface NowConfig {
  /** ISO date, used for the <time> element's datetime attribute. */
  lastUpdated: string;
  /** Human form of the same date. Keep the two in sync. */
  lastUpdatedDisplay: string;
  /** The month this snapshot describes. */
  period: string;
  intro: string;
  sections: NowSection[];
}

export const nowConfig: NowConfig = {
  lastUpdated: "2026-10-06",
  lastUpdatedDisplay: "October 6, 2026",
  period: "October 2026",
  intro:
    "A snapshot of what has my attention this month: the certifications I am working through, what I am building and teaching, and what I am reading.",

  sections: [
    {
      id: "studying",
      label: "· Now · Studying",
      heading: "What I am studying",
      summary:
        "Three certification tracks in progress and the coursework underneath them, with where each one currently stands.",
      items: [
        {
          title: "CompTIA Security+",
          detail:
            "Working through the SY0-701 objectives.",
        },
        {
          title: "CompTIA Network+",
          detail:
            "Working through the Network+ objectives, including addressing and switching.",
        },
        {
          title: "Cisco CCNA",
          detail:
            "Routing and switching fundamentals.",
        },
        {
          title: "CYBER.ORG coursework",
          detail:
            "Recon with WHOIS and nslookup, search operators, ARP poisoning, and packet analysis in Wireshark. Classroom labs that map directly onto competition categories.",
        },
      ],
    },

    {
      id: "building",
      label: "· Now · Building",
      heading: "What I am building",
      items: [
        {
          title: "The South CTA server lab",
          detail:
            "Independently designing and deploying the cybersecurity program's server lab for hands-on student training, after writing a 16-page equipment-gap report for district administration and receiving authority and funding to equip it.",
        },
        {
          title: "The home data center",
          detail:
            "Dell PowerEdge servers and Cisco switching, with about a petabyte of raw storage across 32 Dell PowerVault disk shelves in RAID 6. Keeping it running is hands-on work: CPU, memory, and drive upgrades, BIOS and firmware, and iDRAC.",
        },
        {
          title: "Field Notes",
          detail:
            "A technical post most days on networking, security, storage, virtualization, and operations.",
          href: "/blog",
        },
        {
          title: "Hyperscale",
          detail:
            "An interactive 3D data center build, in the browser. Rack layout, infrastructure design, and the constraints that make those decisions interesting.",
          href: "/game",
        },
        {
          title: "Browser tools",
          detail:
            "Small utilities for subnet arithmetic, packet header references, and cipher and encoding work. They run locally and upload nothing.",
          href: "/tools",
        },
      ],
    },

    {
      id: "teaching",
      label: "· Now · Teaching",
      heading: "What I am teaching",
      items: [
        {
          title: "Cybersecurity I",
          detail:
            "Teaching assistant for the course: guiding freshmen through its hands-on labs and helping students prepare for the National Cyber League.",
        },
      ],
    },

    {
      id: "reading",
      label: "· Now · Reading",
      heading: "What I am reading",
      summary:
        "Primary sources over summaries, mostly. A specification tells you what a protocol promises; a blog post tells you what one person remembered about it.",
      items: [
        {
          title: "RFCs, at the source",
          detail:
            "The standards themselves rather than articles about them. A write-up covers a method for getting through one without stalling on the first page.",
          href: "/blog/how-to-read-an-rfc",
        },
        {
          title: "Wireshark documentation and real captures",
          detail:
            "Reading the display filter reference next to real traffic. Packet analysis is a fast way to find out where an understanding of a protocol is approximate.",
          href: "/blog/wireshark-packet-analysis",
        },
        {
          title: "Certification objective lists",
          detail:
            "Security+, Network+, and CCNA blueprints, read as a map of gaps rather than a reading list. Anything that cannot be explained out loud is a candidate for the next lab.",
        },
      ],
    },
  ],
};
