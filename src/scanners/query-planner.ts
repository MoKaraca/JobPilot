import { foldTrAscii, normalizeTrLower } from './utils.js';

const TURKISH_CHAR_OR_WORD_RX =
  /[çğıöşüÇĞİÖŞÜ]|\b(siber|guvenlik|güvenlik|staj|stajyer|stajyeri|zorunlu|muhendis|mühendis|muhendisligi|mühendisliği|bilgisayar|yazilim|yazılım|ag|ağ|bulut|sistem|veri|finans|pazarlama|tasarim|tasarım|endustri|endüstri|makine|elektrik|elektronik|aday|uzun\s+donem|uzun\s+dönem|isletme|işletme|muhasebe|denetim|insan\s+kaynaklari|insan\s+kaynakları|operasyon|tedarik|lojistik|satis|satış|is\s+gelistirme|iş\s+geliştirme|danismanlik|danışmanlık|strateji|yonetici|yönetici|kurumsal)\b/i;

function stripParentheticalNotes(raw: string): string {
  return raw
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripInternshipModifiers(raw: string): string {
  return raw
    .replace(
      /\b(intern|internship|internships|trainee|traineeship|working\s+student|werkstudent|staj|stajyer|stajyeri|zorunlu|uzun\s+d[oö]nem|k[ıi]sa\s+d[oö]nem|aday\s+m[uü]hendis|aday\s+muhendis|part[-\s]*time|yar[ıi]\s+zamanl[ıi])\b/gi,
      ' '
    )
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

  for (const s of seeds) {
    const parts = s.includes('/')
      ? s
          .split('/')
          .map((p) => p.trim())
          .filter(Boolean)
      : [s];
    const hasInternSuffix = /\b(intern|internship|trainee|staj|stajyer|stajyeri)\b/i.test(s);

    for (const p of parts) {
      if (!TURKISH_CHAR_OR_WORD_RX.test(p)) {
        const cleanEn =
          internshipOnly && !/\b(intern|internship|trainee|student|staj)\b/i.test(p)
            ? `${p} Intern`
            : hasInternSuffix && !/\b(intern|internship|trainee)\b/i.test(p)
              ? `${p} Intern`
              : p;
        enSet.add(cleanEn);
        if (!internshipOnly) {
          enSet.add(p);
        }
      } else {
        const cleanTr =
          internshipOnly &&
          !/\b(staj[a-zçğıöşü]*|aday\s+m[uü]hendis|uzun\s+d[oö]nem|k[ıi]sa\s+d[oö]nem|intern)\b/i.test(
            normalizeTrLower(p)
          )
            ? `${p} Stajyeri`
            : p;
        trSet.add(cleanTr);
        if (!internshipOnly) {
          trSet.add(p);
        }
      }
    }
  }

  const combinedFolded = foldTrAscii(seeds.join(' '));
  const hasCyber = /\b(cyber|cybersecurity|security|soc|siem|pentest|infosec|siber|guvenlik|bilgi guvenligi)\b/.test(
    combinedFolded
  );
  const hasNetwork = /\b(network|networking|ccna|routing|telekom|ag|haberlesme)\b/.test(
    combinedFolded
  );
  const hasDevops =
    /\b(devops|cloud|linux|sre|platform|infrastructure|docker|kubernetes|bulut|altyapi|sistem)\b/.test(
      combinedFolded
    );
  const hasSoftware =
    /\b(software|backend|frontend|fullstack|full-stack|web|mobile|computer|yazilim|bilgisayar|developer)\b/.test(
      combinedFolded
    );
  const hasData = /\b(data|ai|ml|machine learning|analytics|veri|yapay zeka|analist)\b/.test(
    combinedFolded
  );
  const hasElectronics = /\b(embedded|firmware|robotics|ros|elektronik|elektrik|gomulu|otomasyon)\b/.test(
    combinedFolded
  );
  const hasEngineeringAny =
    hasCyber ||
    hasNetwork ||
    hasDevops ||
    hasSoftware ||
    hasData ||
    hasElectronics ||
    /\b(engineer|engineering|muhendis|muhendisligi|teknik)\b/.test(combinedFolded);
  const hasMarketing = /\b(marketing|pazarlama|growth|seo|social media|sosyal medya|brand|marka)\b/.test(
    combinedFolded
  );
  const hasFinance = /\b(finance|financial|finans|ekonomi)\b/.test(combinedFolded);
  const hasProductDesign = /\b(product|ux|ui|design|tasarim|urun)\b/.test(combinedFolded);
  const hasHR = /\b(hr|human resources|people|talent|recruiting|insan kaynaklari|ik)\b/.test(
    combinedFolded
  );
  const hasOperations =
    /\b(operations|supply chain|logistics|procurement|operasyon|tedarik|lojistik|satinalma)\b/.test(
      combinedFolded
    );
  const hasConsultingStrategy =
    /\b(consulting|strategy|business analyst|business analysis|danismanlik|strateji|is analisti)\b/.test(
      combinedFolded
    );
  const hasBizDevSales =
    /\b(business development|sales|commercial|key account|is gelistirme|satis|ticari)\b/.test(
      combinedFolded
    );
  const hasAccountingAudit =
    /\b(accounting|audit|controlling|tax|muhasebe|denetim|vergi|mali isler)\b/.test(
      combinedFolded
    );
  const hasManagementTrainee =
    /\b(management trainee|business administration|isletme|yonetici adayi|genel yonetim)\b/.test(
      combinedFolded
    );

  if (hasCyber) {
    enSet.add(internshipOnly ? 'Cybersecurity Intern' : 'Cybersecurity Engineer');
    enSet.add(internshipOnly ? 'Security Intern' : 'Security Analyst');
    enSet.add(internshipOnly ? 'SOC Analyst Intern' : 'SOC Analyst');
    trSet.add(internshipOnly ? 'Siber Güvenlik Stajyeri' : 'Siber Güvenlik Uzmanı');
    trSet.add(internshipOnly ? 'Bilgi Güvenliği Stajyeri' : 'Bilgi Güvenliği');
  }

  if (hasNetwork) {
    enSet.add(internshipOnly ? 'Network Engineering Intern' : 'Network Engineer');
    enSet.add(internshipOnly ? 'Network Intern' : 'Network Specialist');
    trSet.add(internshipOnly ? 'Ağ ve Sistem Stajyeri' : 'Ağ ve Sistem Mühendisi');
  }

  if (hasDevops) {
    enSet.add(internshipOnly ? 'DevOps Intern' : 'DevOps Engineer');
    enSet.add(internshipOnly ? 'Cloud Intern' : 'Cloud Engineer');
    enSet.add(internshipOnly ? 'Linux Intern' : 'Systems Engineer');
    trSet.add(internshipOnly ? 'DevOps Stajyeri' : 'DevOps Mühendisi');
    trSet.add(internshipOnly ? 'Sistem Mühendisi Stajyeri' : 'Sistem Mühendisi');
  }

  if (hasDevops || hasCyber) {
    enSet.add(internshipOnly ? 'IT Intern' : 'IT Infrastructure Engineer');
    trSet.add(internshipOnly ? 'Bilgi İşlem Stajyeri' : 'Bilgi İşlem');
  }

  if (hasSoftware) {
    enSet.add(internshipOnly ? 'Software Engineering Intern' : 'Software Engineer');
    trSet.add(internshipOnly ? 'Yazılım Stajyeri' : 'Yazılım Mühendisi');
    trSet.add(internshipOnly ? 'Bilgisayar Mühendisliği Stajyeri' : 'Bilgisayar Mühendisi');
  }

  if (hasData) {
    enSet.add(internshipOnly ? 'Data Science Intern' : 'Data Scientist');
    enSet.add(internshipOnly ? 'AI Intern' : 'AI Engineer');
    trSet.add(internshipOnly ? 'Veri Bilimi Stajyeri' : 'Veri Bilimci');
    trSet.add(internshipOnly ? 'Yapay Zeka Stajyeri' : 'Yapay Zeka Mühendisi');
  }

  if (hasElectronics) {
    enSet.add(internshipOnly ? 'Embedded Systems Intern' : 'Embedded Software Engineer');
    trSet.add(internshipOnly ? 'Gömülü Sistemler Stajyeri' : 'Gömülü Sistem Mühendisi');
  }

  if (hasMarketing) {
    enSet.add(internshipOnly ? 'Marketing Intern' : 'Marketing Specialist');
    trSet.add(internshipOnly ? 'Pazarlama Stajyeri' : 'Pazarlama Uzmanı');
  }

  if (hasFinance) {
    enSet.add(internshipOnly ? 'Finance Intern' : 'Financial Analyst');
    trSet.add(internshipOnly ? 'Finans Stajyeri' : 'Finans Analisti');
  }

  if (hasProductDesign) {
    enSet.add(internshipOnly ? 'Product Intern' : 'Product Manager');
    trSet.add(internshipOnly ? 'Ürün Yönetimi Stajyeri' : 'Ürün Yöneticisi');
  }

  if (hasHR) {
    enSet.add(internshipOnly ? 'HR Intern' : 'HR Specialist');
    enSet.add(internshipOnly ? 'People & Culture Intern' : 'People & Culture Specialist');
    trSet.add(internshipOnly ? 'İnsan Kaynakları Stajyeri' : 'İnsan Kaynakları Uzmanı');
  }

  if (hasOperations) {
    enSet.add(internshipOnly ? 'Operations Intern' : 'Operations Specialist');
    enSet.add(internshipOnly ? 'Supply Chain Intern' : 'Supply Chain Specialist');
    trSet.add(internshipOnly ? 'Operasyon Stajyeri' : 'Operasyon Uzmanı');
    trSet.add(internshipOnly ? 'Tedarik Zinciri Stajyeri' : 'Tedarik Zinciri Uzmanı');
  }

  if (hasConsultingStrategy) {
    enSet.add(internshipOnly ? 'Business Analyst Intern' : 'Business Analyst');
    enSet.add(internshipOnly ? 'Strategy Intern' : 'Management Consultant');
    trSet.add(internshipOnly ? 'İş Analisti Stajyeri' : 'İş Analisti');
    trSet.add(internshipOnly ? 'Strateji ve İş Geliştirme Stajyeri' : 'Yönetim Danışmanı');
  }

  if (hasBizDevSales) {
    enSet.add(internshipOnly ? 'Business Development Intern' : 'Business Development Specialist');
    enSet.add(internshipOnly ? 'Commercial Intern' : 'Commercial Specialist');
    trSet.add(internshipOnly ? 'İş Geliştirme Stajyeri' : 'İş Geliştirme Uzmanı');
    trSet.add(internshipOnly ? 'Satış Stajyeri' : 'Satış Uzmanı');
  }

  if (hasAccountingAudit) {
    enSet.add(internshipOnly ? 'Accounting Intern' : 'Financial Controller');
    enSet.add(internshipOnly ? 'Audit Intern' : 'Auditor');
    trSet.add(internshipOnly ? 'Muhasebe Stajyeri' : 'Muhasebe Uzmanı');
    trSet.add(internshipOnly ? 'Denetim Stajyeri' : 'Denetim Uzmanı');
  }

  if (hasManagementTrainee) {
    enSet.add('Management Trainee');
    enSet.add(internshipOnly ? 'Business Administration Intern' : 'Business Operations Specialist');
    trSet.add(internshipOnly ? 'İşletme Stajyeri' : 'İşletme Uzmanı');
    trSet.add('Yönetici Adayı');
    if (internshipOnly) {
      trSet.add('Uzun Dönem Stajyer');
    }
  }

  // Add high-yield Turkish early-career / candidate-engineer terminology when searching internships in TR
  if (internshipOnly && seeds.length > 0) {
    const coreStem = stripInternshipModifiers(seeds[0]);
    if (hasEngineeringAny) {
      trSet.add('Aday Mühendis');
      trSet.add('Uzun Dönem Stajyer');
    } else if (coreStem.length >= 3 && trSet.size === 0) {
      trSet.add(`${coreStem} Stajyeri`);
    }
  }

  // Fallback only if user configured neither searchQueries nor targetRoles
  if (enSet.size === 0 && trSet.size === 0) {
    enSet.add(internshipOnly ? 'Intern' : 'Business Specialist');
    trSet.add(internshipOnly ? 'Stajyer' : 'Uzman');
  }

  // Ensure both sets are populated for cross-language job boards (many TR companies post in English!)
  const enCombined = Array.from(enSet);
  const trCombined = Array.from(new Set([...trSet, ...enCombined.slice(0, 6)]));
  const allQueries = Array.from(new Set([...enCombined, ...trCombined]));

  return {
    allQueries,
    enQueries: enCombined.length > 0 ? enCombined : allQueries.slice(0, 6),
    trQueries: trCombined.length > 0 ? trCombined : allQueries.slice(0, 8),
  };
}
