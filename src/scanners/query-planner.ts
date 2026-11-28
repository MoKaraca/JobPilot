const TURKISH_CHAR_RX = /[çğıöşüÇĞİÖŞÜ]|\b(siber|güvenlik|staj|stajyer|stajyeri|zorunlu|mühendis|mühendisliği|bilgisayar|yazılım|ağ|bulut|sistem)\b/i;

function stripParentheticalNotes(raw: string): string {
  return raw
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface PlannedQueries {
  allQueries: string[];
  enQueries: string[];
  trQueries: string[];
}

export function buildBilingualQueryPlan(
  rawQueries: string[],
  targetRoles: string[],
  internshipOnly = true
): PlannedQueries {
  const seeds = [...rawQueries, ...targetRoles]
    .map(stripParentheticalNotes)
    .filter((s) => s.length >= 2);

  const enSet = new Set<string>();
  const trSet = new Set<string>();

  const combinedLower = seeds.join(' ').toLowerCase();
  const hasCyber = /cyber|security|soc|siem|pentest|infosec|siber|güvenlik/.test(combinedLower);
  const hasNetwork = /network|ccna|routing|telekom|ağ\b/.test(combinedLower);
  const hasDevops = /devops|cloud|linux|sre|platform|infrastructure|docker|kubernetes|bulut|altyapı|sistem/.test(
    combinedLower
  );
  const hasSoftware = /software|backend|computer|yazılım|bilgisayar|developer|engineer/.test(
    combinedLower
  );

  for (const s of seeds) {
    if (!TURKISH_CHAR_RX.test(s)) {
      // Split slash-combined English roles like "DevOps / Cloud Intern" into clean search queries
      if (s.includes('/')) {
        const parts = s
          .split('/')
          .map((p) => p.trim())
          .filter(Boolean);
        const hasInternSuffix = /\b(intern|internship|trainee)\b/i.test(s);
        for (const p of parts) {
          const clean =
            hasInternSuffix && !/\b(intern|internship|trainee)\b/i.test(p) ? `${p} Intern` : p;
          enSet.add(clean);
        }
      } else {
        enSet.add(s);
      }
    } else {
      trSet.add(s);
    }
  }

  if (hasCyber) {
    enSet.add(internshipOnly ? 'Cybersecurity Intern' : 'Cybersecurity');
    enSet.add(internshipOnly ? 'Security Intern' : 'Security Analyst');
    enSet.add(internshipOnly ? 'SOC Analyst Intern' : 'SOC Analyst');
    trSet.add('Siber Güvenlik Stajyeri');
    trSet.add('Bilgi Güvenliği Stajyeri');
  }

  if (hasNetwork) {
    enSet.add(internshipOnly ? 'Network Engineering Intern' : 'Network Engineer');
    enSet.add(internshipOnly ? 'Network Intern' : 'Network Administrator');
    trSet.add('Ağ ve Sistem Stajyeri');
  }

  if (hasDevops) {
    enSet.add(internshipOnly ? 'DevOps Intern' : 'DevOps Engineer');
    enSet.add(internshipOnly ? 'Cloud Intern' : 'Cloud Engineer');
    enSet.add(internshipOnly ? 'Linux Intern' : 'Systems Engineer');
    trSet.add('DevOps Stajyeri');
    trSet.add('Sistem ve Ağ Stajyeri');
  }

  if (hasDevops || hasCyber) {
    enSet.add(internshipOnly ? 'IT Intern' : 'IT Support Engineer');
    trSet.add('Bilgi İşlem Stajyeri');
  }

  if (hasSoftware || (enSet.size === 0 && trSet.size === 0)) {
    enSet.add(internshipOnly ? 'Software Engineering Intern' : 'Software Engineer');
    trSet.add('Yazılım Stajyeri');
    trSet.add('Bilgisayar Mühendisliği Stajyeri');
  }

  // Also include core English tech queries on TR boards because many TR tech companies post in English
  const trCombined = Array.from(new Set([...trSet, ...Array.from(enSet).slice(0, 6)]));
  const enCombined = Array.from(enSet);
  const allQueries = Array.from(new Set([...enCombined, ...trCombined]));

  return {
    allQueries,
    enQueries: enCombined.length > 0 ? enCombined : ['Software Engineer Intern'],
    trQueries: trCombined.length > 0 ? trCombined : ['Yazılım Stajyeri', 'Software Engineer Intern'],
  };
}
