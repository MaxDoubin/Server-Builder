import { PRESS } from "./pressConfig";

/**
 * PRESS is defined in pressConfig.ts so the footer and home page can import it
 * without pulling this module into the entry chunk. It is re-exported here, so
 * `import { PRESS } from "./siteConfig"` keeps working everywhere else.
 */
export { PRESS };

export const siteConfig = {
  name: "Max Doubin",
  tagline: "Cybersecurity, Enterprise Networking, Systems Infrastructure, and Community Leadership",
  shortBio:
    "Max Doubin is a 10th-grade cybersecurity student at South Career and Technical Academy in Las Vegas, Nevada. His work spans enterprise networking, server infrastructure, competitive cybersecurity, percussion performance, and community leadership.",
  fullBio: [
    "Max Doubin studies Cybersecurity at South Career and Technical Academy in Las Vegas, Nevada. He is a systems enthusiast with hands-on experience in networking, server infrastructure, and cybersecurity competition, supported by formal coursework and independent lab work.",
    "His technical work centers on a large home data center that he designed, built, and operates: Dell PowerEdge servers, about a petabyte of raw storage across 32 Dell PowerVault disk shelves in RAID 6, enterprise switching and segmentation, virtualization, and the power, cooling, and cabling planning that keeps it running.",
    "Alongside technical work, Max is active in public service, student leadership, music, and teaching. He leads student organizations, is a teaching assistant for Cybersecurity I, serves in civic and state advisory roles, has volunteered as a youth coding camp instructor, and performs as a competitive percussionist.",
  ],
  email: "max@maxdoubin.com",
  social: {
    instagram: {
      handle: "@maxdoubin",
      url: "https://instagram.com/maxdoubin",
    },
    github: {
      handle: "MaxDoubin",
      url: "https://github.com/MaxDoubin",
    },
  },
  siteUrl: "https://maxdoubin.com",

  currently: [
    {
      category: "Cybersecurity & Competition",
      items: [
        "1st place in the Clark County School District capture the flag tournament at CyberWeek@UNLV, 2026",
        "1st place in the National Cyber League Fall 2026 Gymnasium (preseason), rank 1 of 6,518, the first student to reach 100 percent completion with 100 percent accuracy",
        "Top 1 percent of competitors in the National Cyber League Fall 2025 Individual Game",
        "Active on Cyber Skyline with CTF experience in OSINT, cryptography, log analysis, hash cracking, network forensics, and web exploitation",
        "Oracle Cloud Infrastructure Architect Associate, Oracle Multicloud Foundations Associate and Oracle Data Center Operations Foundations Associate (2026)",
        "CompTIA Tech+ certified (April 2026) and passed CompTIA A+ Core 1 (December 2026), currently pursuing CompTIA A+ Core 2, Security+, Network+, and Cisco CCNA",
        "Fortinet NSE 1, NSE 2 and NSE 3 Certified in Cybersecurity and FortiGate 7.6 Operator (2026)",
        "TOSA CyberCitizen, a perfect 1000 out of 1000 at the Expert level (2026)",
        "cPanel & WHM System Administrator I and II (2026)",
        "Plesk Obsidian Associate, Professional, Linux Expert and Windows Expert (2026)",
      ],
    },
    {
      category: "Leadership & Community",
      items: [
        "Teaching assistant for Cybersecurity I, guiding freshmen through labs and National Cyber League preparation",
        "Independently designing and deploying a server lab for the South CTA cybersecurity program",
        "President of the South CTA Cyber Club since 2025",
        "President of the South CTA Music Club since 2025",
        "Organizational manager of the South CTA Varsity Quiz team since 2025",
        "Co-President of the South CTA Saber Scholar Institute since December 2026, representing the Leadership Academy",
        "Interclub Council member at South CTA since 2026",
        "Cybersecurity Committee Chair for SkillsUSA at South CTA since 2026",
        "Chief of Information Technology for SkillsUSA at South CTA since 2026",
        "Commissioner on the City of Henderson Blue Ribbon Commission on Educational Excellence and Youth Opportunity since 2025",
        "Youth Advisory Council member for the Nevada Office of Workforce Innovation (OWINN) since 2025",
        "Keynote panelist at the 2026 A4LE Southwest Region Conference",
        "Proposed and led a student team's network risk assessment, presented to school administration and the Clark County School District networking team",
      ],
    },
    {
      category: "Music & Performance",
      items: [
        "Three-time Nevada All-State Band selection (2023, 2024, and 2026)",
        "Three-time Honor Band of Nevada selection (2022, 2023, and 2024)",
        "First chair percussion, Nevada All-State Band, 2024",
        "Pinecrest Conservatory Outstanding Percussionist Award (2023 and 2024)",
        "2nd place in the 2026 Clark County School District Battle of the Bands, helping lead South CTA's rock band",
        "President of the South CTA Music Club since 2025",
      ],
    },
    {
      category: "Home Data Center",
      items: [
        "Designed, built, and operates a large home data center of Dell PowerEdge servers and Cisco switching",
        "About 1 PB of raw storage across 32 Dell PowerVault MD1200 and MD1220 disk shelves in RAID 6",
        "Enterprise switching, VLAN segmentation, and application delivery",
        "Virtualization and backup strategy",
        "Power, cooling, and structured cabling planning",
      ],
    },
    {
      category: "Academics & Coursework",
      items: [
        "Class of 2029, part of the school's first graduating class, helping build the cybersecurity program from the ground up",
        "Scored 5, the highest score on the scale, on both AP Computer Science Principles and AP Human Geography",
        "Currently taking AP Seminar, AP World History: Modern, and AP Precalculus",
        "CYBER.ORG coursework including Google Dorking, WHOIS/nslookup recon, ARP poisoning, and Wireshark or PCAP analysis",
        "Preferred languages: Python and JavaScript",
      ],
    },
  ],

  skillCategories: [
    {
      name: "Cybersecurity",
      skills: [
        "National Cyber League",
        "Cyber Skyline",
        "OSINT",
        "Cryptography",
        "Log Analysis",
        "Hash Cracking",
        "Network Forensics",
        "Web Exploitation",
        "Fortinet FortiGate",
        "Cisco ASA",
        "Firewall Rules and ACLs",
        "VPNs",
        "Wireshark",
      ],
    },
    {
      name: "Networking",
      skills: [
        "Cisco Catalyst",
        "HPE Aruba",
        "Ruckus Wireless",
        "Ubiquiti UniFi",
        "VLAN Segmentation",
        "10G SFP+ and Fiber",
        "Cabling and Patch Fields",
        "Telemetry and Monitoring",
        "Application Delivery Control",
      ],
    },
    {
      name: "Systems Infrastructure",
      skills: [
        "Dell PowerEdge (12th to 14th Gen)",
        "Dell PowerVault Disk Shelves",
        "RAID 6",
        "iDRAC",
        "BIOS and Firmware",
        "Virtualization",
        "Rack Design",
        "Power and Cooling Awareness",
        "Home Lab Operations",
      ],
    },
    {
      name: "Development & Tooling",
      skills: [
        "Python",
        "JavaScript",
        "TypeScript",
        "Vite",
        "Tailwind CSS",
        "Drizzle ORM",
        "GitHub",
        "Technical Documentation",
      ],
    },
    {
      name: "Academics & Certifications",
      skills: [
        "Oracle Cloud Infrastructure Architect Associate (2026)",
        "Oracle Multicloud Foundations Associate (2026)",
        "Oracle Data Center Operations Foundations Associate (2026)",
        "cPanel & WHM System Administrator I and II, CWSA-1 and CWSA-2 (2026)",
        "Plesk Obsidian Associate, Professional, Linux Expert and Windows Expert (2026)",
        "TOSA CyberCitizen, 1000/1000 Expert (2026)",
        "CompTIA Tech+ (April 2026)",
        "CompTIA A+ Core 1 (220-1201) passed (December 2026), Core 2 in progress",
        "Google Analytics Certification (2026)",
        "Neo4j Certified Professional, 93.8/100 (2026)",
        "Fortinet NSE 1, NSE 2, NSE 3 (2026)",
        "FortiGate 7.6 Operator (2026)",
        "Databricks Academy accreditations: Platform Administrator, AWS and GCP Platform Architect, and Databricks, Generative AI and AI Agent Fundamentals (2026)",
        "Qualys certifications: Vulnerability Management, Detection and Response (VMDR) and 17 more (2026)",
        "Cisco Networking Academy Ethical Hacker course (2026)",
        "Cisco Networking Academy and Splunk Cybersecurity Defense Analyst career path (2026)",
        "Cisco Networking Academy Network Technician career path (2026)",
        "Palo Alto Networks Cybersecurity, Network Security, Cloud Security and Security Operations Fundamentals courses (2026)",
        "OPSWAT Academy Introduction to Critical Infrastructure Protection (ICIP) certificate (2026)",
        "CISA ICS Cybersecurity (300) and ICS Cybersecurity Evaluation (401) courses, about 22 contact hours (2026)",
        "arcX Foundation Level Threat Intelligence Analyst certificate (2026)",
        "New Relic Verified APM Practitioner, all six exams passed (2026)",
        "Netskope Academy SASE Accreditation certificate (2026)",
        "Barracuda Campus CGF02 CloudGen Firewall Large-Scale Management certification (2026, valid until November 2028)",
        "Nutanix University ECA 6.10 and AAPM courses (2026)",
        "Anthropic Claude Academy, 23 badges (2026)",
        "CompTIA Security+ (in progress)",
        "CompTIA Network+ (in progress)",
        "Cisco CCNA (in progress)",
        "AP Computer Science Principles (scored 5)",
        "AP Human Geography (scored 5)",
        "AP Seminar",
        "AP World History: Modern",
        "AP Precalculus",
        "CYBER.ORG Coursework",
      ],
    },
  ],

  leadership: [
    {
      title: "Teaching Assistant",
      org: "Cybersecurity I, South CTA",
      details: [
        "Guides freshmen through the course's hands-on labs",
        "Helps students prepare for the National Cyber League",
      ],
    },
    {
      title: "Server Lab Architect",
      org: "South CTA Cybersecurity Program",
      details: [
        "Independently designing and deploying the program's server lab to support hands-on student training",
        "Wrote a 16-page equipment-gap report for district administration and received authority and funding to equip the lab",
      ],
    },
    {
      title: "President",
      org: "South CTA Cyber Club",
      details: [
        "Leads cybersecurity preparation, training, and student engagement since 2025",
        "Led South CTA to 3rd nationally among high schools in the Fall 2026 Cyber Power Rankings, after helping it to 7th with an all-freshman team in Fall 2025",
      ],
    },
    {
      title: "President",
      org: "South CTA Music Club",
      details: [
        "Leads club activities, coordination, and student participation since 2025",
        "Leads and organizes rehearsals and performances for South CTA's rock band, jazz band, choir, and chamber orchestra",
        "Helped lead the rock band to a 2nd place finish in the 2026 Clark County School District Battle of the Bands",
      ],
    },
    {
      title: "Organizational Manager",
      org: "South CTA Varsity Quiz",
      details: [
        "Has been the Varsity Quiz team's organizational manager since 2025",
        "Member of the all-freshman team that reached the 2026 Blue League finals on Vegas PBS and finished runner-up",
      ],
    },
    {
      title: "Co-President",
      org: "Saber Scholar Institute, South CTA",
      details: [
        "President for the Leadership Academy in the Saber Scholar Institute since December 2026, representing its five programs: Biomedical Science, Sports Medicine, Finance & Business, Cyber Defense & Advanced Computing, and Education & Leadership",
        "The Saber Scholar Institute is the school's program for students taking Advanced Placement, Dual Enrollment, and Honors courses",
      ],
    },
    {
      title: "Interclub Council Member",
      org: "South CTA",
      details: ["Has served on the school's Interclub Council since 2026"],
    },
    {
      title: "Cybersecurity Committee Chair",
      org: "SkillsUSA at South CTA",
      details: ["Has chaired the cybersecurity committee since 2026"],
    },
    {
      title: "Chief of Information Technology",
      org: "SkillsUSA at South CTA",
      details: ["Has served as Chief of Information Technology since 2026"],
    },
    {
      title: "Commissioner",
      org: "City of Henderson Blue Ribbon Commission on Educational Excellence and Youth Opportunity",
      details: [
        "Has served on the commission since 2025",
        "Contributes student perspective to civic and community discussions",
      ],
    },
    {
      title: "Youth Advisory Council Member",
      org: "Nevada Office of Workforce Innovation (OWINN)",
      details: [
        "Has served on the state's youth advisory council since 2025",
        "Supports discussion around workforce readiness and opportunity",
      ],
    },
    {
      title: "Big Future Ambassador",
      org: "College Board",
      details: [
        "Represented student perspective and outreach through College Board programs from 2025 to 2026",
      ],
    },
    {
      title: "Member",
      org: "Hope Squad at Pinecrest Inspirada",
      details: [
        "Served on Hope Squad, a peer support and suicide prevention program, from 2024 to 2025",
      ],
    },
    {
      title: "Treasurer",
      org: "Student Council at Pinecrest Inspirada",
      details: [
        "Served as Student Council treasurer from 2024 to 2025",
      ],
    },
    {
      title: "Student Technology Aide",
      org: "Pinecrest Academy of Nevada, Inspirada",
      details: [
        "Worked alongside the school's on-site technician from 2022 to 2025, handling technology help around campus independently",
        "Assisted with installing Ruckus access points and switches during the campus's summer 2025 migration away from Ubiquiti equipment",
      ],
    },
    {
      title: "Volunteer Instructor",
      org: "Code Central Coding Camps",
      details: [
        "Volunteered as a coding camp instructor in 2022, teaching coding to beginners",
      ],
    },
    {
      title: "Former President",
      org: "NJHS at Pinecrest Inspirada",
      details: [
        "Served as chapter president from 2024 to 2025",
        "Received the NJHS Outstanding Achievement Award scholarship in 2025",
      ],
    },
    {
      title: "Former Treasurer",
      org: "NJHS at Pinecrest Inspirada",
      details: ["Served as chapter treasurer from 2023 to 2024"],
    },
  ],

  achievements: [
    {
      title: "1st Place, CCSD Capture the Flag at CyberWeek@UNLV",
      description:
        "Won first place in the Clark County School District capture the flag tournament at CyberWeek@UNLV in 2026, a competition covering cryptography, forensics, log analysis, OSINT and reverse engineering.",
    },
    {
      title: "1st Place, NCL Fall 2026 Gymnasium",
      description:
        "Placed first in the National Cyber League's Fall 2026 Gymnasium, the preseason practice round, ranked 1 of 6,518 and the first student to reach 100 percent completion with 100 percent accuracy.",
    },
    {
      title: "3rd Place, Congressional App Challenge, NV-3",
      description:
        "Placed 3rd in Congresswoman Susie Lee's 2026 Congressional App Challenge for Nevada's 3rd Congressional District, announced in December 2026, with Home Radar, a free, open-source home network security appliance. The Congressional App Challenge is the U.S. House of Representatives' annual coding competition for students.",
    },
    {
      title: "Keynote Panelist, A4LE Southwest Region Conference",
      description:
        "The student on the keynote panel at the Association for Learning Environments' 2026 Southwest Region Conference in Las Vegas, Lighting the Way: Shaping the Future of Learning. The keynote, Jeanine Collins's The Architecture of Trust, took place at South Career and Technical Academy on April 30, 2026 and featured a panel of a learner, a school leader and a system leader.",
    },
    {
      title: "Network Risk Assessment Team Lead",
      description:
        "Proposed a network security risk assessment as a project-based learning project, led the student team that carried it out, and presented the findings to school administration and the Clark County School District networking team in May 2026.",
    },
    {
      title: "Top 1 Percent, National Cyber League",
      description:
        "Placed in the top 1 percent of competitors in the National Cyber League Fall 2025 Individual Game, across open source intelligence, cryptography, log analysis, password cracking, network forensics and web exploitation.",
    },
    {
      title: "3rd Among U.S. High Schools",
      description:
        "Led South Career and Technical Academy to 3rd nationally among high schools in the Fall 2026 Cyber Power Rankings. Cyber Skyline compiles the rankings from each school's top team, its top individual, and the participation of its students. The school's top team ranked 2nd and the school ranked 1st in participation.",
    },
    {
      title: "3rd Among High School Teams, NCL Fall 2026 Team Game",
      description:
        "Placed 3rd among high school teams on the all-modules leaderboard of the National Cyber League Fall 2026 Team Game, playing as the team ~|\\Th3_El!t3$/|~. The team was 1st in Scanning and Reconnaissance and 2nd in Enumeration and Exploitation, Forensics, and Password Cracking.",
    },
    {
      title: "7th Among U.S. High Schools, Fall 2025",
      description:
        "South Career and Technical Academy placed 7th nationally among high schools in the Fall 2025 Cyber Power Rankings with an all-freshman team. Cyber Skyline compiles the rankings from each school's top team, its top individual, and the participation of its students. The school ranked 6th on the individual component.",
    },
    {
      title: "Oracle Certified, Cloud and Data Center",
      description:
        "Earned the Oracle Cloud Infrastructure Architect Associate (1Z0-1072-26), Oracle Multicloud Foundations Associate (1Z0-1144-26) and Oracle Data Center Operations Foundations Associate (1Z0-3000) certifications in 2026.",
    },
    {
      title: "Plesk Obsidian, All Four Levels",
      description:
        "Earned all four Plesk University certifications for Plesk Obsidian in 2026: Associate, Professional, Linux Expert and Windows Expert.",
    },
    {
      title: "Perfect Score, TOSA CyberCitizen",
      description:
        "Scored 1000 out of 1000 on the TOSA CyberCitizen certification in 2026, the top of its Expert band, across the cybersecurity ecosystem, securing data and devices, secure digital practice, and protection against threats.",
    },
    {
      title: "CompTIA Tech+ Certified",
      description:
        "Earned the CompTIA Tech+ certification in April 2026 while continuing work toward Security+, Network+, and Cisco CCNA.",
    },
    {
      title: "Fortinet Training Institute Credentials",
      description:
        "Earned NSE 1, NSE 2 and NSE 3 Certified in Cybersecurity, FortiGate 7.6 Operator, Introduction to the Next Generation Firewall, and Fortinet Cybersecurity and Cloud Fundamentals in 2026.",
    },
    {
      title: "Anthropic Claude Academy",
      description:
        "Earned 23 Anthropic Claude Academy badges and completed four Claude Academy courses in 2026, covering the Claude API, Model Context Protocol, Claude Code, agent skills and AI fluency.",
    },
    {
      title: "First Chair Percussion, Nevada All-State Band",
      description:
        "First chair percussion in the Nevada All-State Band in 2024, and selected for the band in 2023, 2024, and 2026.",
    },
    {
      title: "Honor Band of Nevada",
      description: "Selected for the Honor Band of Nevada three times, in 2022, 2023, and 2024.",
    },
    {
      title: "Pinecrest Conservatory Outstanding Percussionist Award",
      description: "Received the Pinecrest Conservatory Outstanding Percussionist Award in 2023 and again in 2024.",
    },
    {
      title: "2nd Place, CCSD Battle of the Bands",
      description:
        "Helped lead South CTA's rock band to a 2nd place finish in the 2026 Clark County School District Battle of the Bands.",
    },
    {
      title: "Runner-Up, 2026 Varsity Quiz Blue League Finals",
      description:
        "Member of South CTA's all-freshman team, which reached the 2026 Varsity Quiz Blue League finals on Vegas PBS and finished runner-up.",
    },
    {
      title: "Student of the Month",
      description:
        "Recognized as Student of the Month at South Career and Technical Academy in October 2025.",
    },
    {
      title: "Volunteer Coding Camp Instructor",
      description:
        "Volunteered as an instructor at Code Central coding camps in 2022, teaching coding to beginners.",
    },
    {
      title: "NJHS Outstanding Achievement Award Scholarship",
      description:
        "Received the National Junior Honor Society Outstanding Achievement Award scholarship in 2025 at Pinecrest Inspirada, where he was chapter president from 2024 to 2025 and treasurer from 2023 to 2024.",
    },
  ],

  projects: [
    {
      id: "afterburner",
      title: "Three Apple Afterburner Cards",
      description:
        "ProRes decode benchmarks on three Apple Afterburner cards in a Mac Pro 7,1, and an investigation into whether each card's Xilinx FPGA could be reprogrammed, stopped deliberately before any flash write. A demonstration also encodes arbitrary data as ProRes video, a working executable included, and recovers it bit-exact through the cards' hardware decoder.",
      tech: ["ProRes", "VideoToolbox", "IOKit", "FPGA", "Benchmarking"],
      category: "security",
      link: "/afterburner",
      coverImage: "/images/projects/afterburner.jpg",
    },
    {
      id: "hyperscale",
      title: "Hyperscale: Data Center Architect",
      description:
        "An interactive 3D data center experience that explores rack systems, infrastructure design, and cinematic hardware storytelling.",
      tech: ["React", "Three.js", "TypeScript", "React Three Fiber"],
      category: "simulation",
      link: "/game",
      isGame: true,
      coverImage: "/images/projects/hyperscale.jpg",
    },
    {
      id: "homelab",
      title: "Home Data Center",
      description:
        "A large home data center designed, built, and operated end to end: Dell PowerEdge servers, about 1 PB of raw storage across 32 Dell PowerVault disk shelves in RAID 6, enterprise switching and segmentation, virtualization, and power and cooling planning.",
      tech: [
        "Enterprise Networking",
        "Storage Infrastructure",
        "Virtualization",
      ],
      category: "networking",
      link: "/topics/homelab",
      coverImage: "/images/projects/homelab.jpg",
    },
    {
      id: "competition",
      title: "Competitive Cybersecurity",
      description:
        "National Cyber League and Cyber Skyline competition across OSINT, cryptography, log analysis, hash cracking, network forensics, and web exploitation. Top 1 percent in the Fall 2025 Individual Game, at a school that placed 3rd nationally among high schools in the Fall 2026 Cyber Power Rankings, up from 7th the year before.",
      tech: ["OSINT", "Cryptography", "Forensics", "Web Exploitation"],
      category: "security",
      link: "/ncl",
      coverImage: "/images/projects/competition.jpg",
    },
    {
      id: "field-notes",
      title: "Field Notes",
      description:
        "A daily technical journal on networking, cybersecurity, storage, virtualization, and the operational side of running infrastructure.",
      tech: ["Technical Writing", "Documentation"],
      category: "writing",
      link: "/blog",
      coverImage: "/images/projects/field-notes.jpg",
    },
  ],
};

export type SiteConfig = typeof siteConfig;
