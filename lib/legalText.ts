/**
 * Canonical legal text for myFuturely Terms of Service and Privacy Policy.
 *
 * This is the single source of truth for legal content — consumed by both the
 * web app (app/login/page.tsx) and the mobile app (nextstep-mobile).
 *
 * Do NOT duplicate these strings elsewhere. Import from this module.
 */

export interface LegalSection {
  heading: string
  body: string
}

export const LEGAL_EFFECTIVE_DATE = 'Effective Date: June 18, 2026 · myFuturely, Inc.'

// ─── Terms of Service ─────────────────────────────────────────────────────────

export const TOS_INTRO =
  'By creating an account and using myFuturely, you agree to be bound by these Terms of ' +
  'Service. Please read them carefully.'

export const TOS_SECTIONS: ReadonlyArray<LegalSection> = [
  {
    heading: '1. Eligibility',
    body:
      'You must be at least 13 years of age to use myFuturely. By registering, you confirm ' +
      'that you meet this requirement. If you are under 18, a parent or guardian must review ' +
      'and agree to these terms on your behalf.',
  },
  {
    heading: '2. Acceptable Use',
    body:
      'You agree to use myFuturely only for lawful purposes. You may not use the platform to ' +
      'harass, threaten, or harm others; post content that is obscene, defamatory, or unlawful; ' +
      'attempt to gain unauthorized access to other accounts or systems; or engage in any ' +
      "activity that disrupts the platform or other users' experience.",
  },
  {
    heading: '3. Account Responsibility',
    body:
      'You are responsible for maintaining the confidentiality of your account credentials. ' +
      'You agree to notify us immediately at support@myfuturely.ai if you suspect unauthorized ' +
      'use of your account. myFuturely is not liable for losses resulting from unauthorized ' +
      'access caused by your failure to keep credentials secure.',
  },
  {
    heading: '4. Virtual Items & Coins',
    body:
      "myFuturely’s marketplace, virtual coins, and in-app items have no real-world monetary " +
      'value and are not redeemable for cash or external goods. myFuturely reserves the right ' +
      'to modify, adjust, or remove virtual items at any time.',
  },
  {
    heading: '5. Intellectual Property',
    body:
      'All content on myFuturely — including the platform design, logos, and software — is ' +
      'owned by myFuturely, Inc. and protected by applicable intellectual property laws. You ' +
      'may not copy, reproduce, or distribute any platform content without prior written consent.',
  },
  {
    heading: '6. Termination',
    body:
      'myFuturely reserves the right to suspend or terminate accounts that violate these Terms ' +
      'of Service, engage in harmful behavior, or misuse the platform. You may delete your ' +
      'account at any time via Settings → Account.',
  },
  {
    heading: '7. Disclaimer & Limitation of Liability',
    body:
      'myFuturely is provided "as is" without warranties of any kind. We do not guarantee ' +
      'uninterrupted service or that academic data fetched from third-party portals will be ' +
      'accurate or complete. To the extent permitted by law, myFuturely is not liable for ' +
      'indirect, incidental, or consequential damages arising from your use of the platform.',
  },
  {
    heading: '8. Changes to Terms',
    body:
      'We may update these Terms periodically. Material changes will be communicated via email ' +
      'or in-app notice. Continued use of myFuturely after such notice constitutes acceptance ' +
      'of the updated Terms.',
  },
]

// ─── Privacy Policy ───────────────────────────────────────────────────────────

export const PRIVACY_INTRO =
  'This Privacy Policy explains how we collect, use, and protect your information when you ' +
  'use our platform.'

export const PRIVACY_SECTIONS: ReadonlyArray<LegalSection> = [
  {
    heading: '1. Information We Collect',
    body:
      'We collect the information you provide when registering (name, email address, and ' +
      'password). If you connect a school portal (such as Home Access Center, PowerSchool, ' +
      'Infinite Campus, or ClassLink) or Canvas, we store the sign-in details or access token you ' +
      'provide, encrypted, so we can keep your grades and assignments up to date; they are used ' +
      'only to fetch your own academic data, and disconnecting the portal or deleting your ' +
      'account removes them. If you connect Google Calendar, we read your calendar events and ' +
      'Google Tasks as described in section 8. We also store the academic data we fetch (such as classes, grades, ' +
      'assignments, and attendance) and collect usage data (pages visited, features used) to ' +
      'improve the platform.',
  },
  {
    heading: '2. How We Use Your Information',
    body:
      'Your information is used to operate and personalize the myFuturely platform, display ' +
      'your grades and academic progress, power AI-assisted features, and communicate important ' +
      'account updates. We do not use your data for advertising or sell it to third parties ' +
      'under any circumstances.',
  },
  {
    heading: '3. Data Sharing',
    body:
      'We do not sell, rent, or share your personal information with third parties except as ' +
      'described here, as required by law, or with your explicit consent. We use service ' +
      'providers for hosting, databases, and email, who process data only to run myFuturely. ' +
      'When you use AI-assisted features, the relevant parts of your request and academic data ' +
      '(for example, your grades, assignments, and first name) are sent to the AI model provider that ' +
      'generates the answer (currently through OpenRouter, and in some cases NVIDIA or Google ' +
      'Gemini). We send only what the feature needs and do not send your password or school ' +
      'portal credentials.',
  },
  {
    heading: '4. Educational Records (FERPA)',
    body:
      'myFuturely is designed to comply with the Family Educational Rights and Privacy Act ' +
      '(FERPA). Academic data fetched from your school portal is used solely to provide you ' +
      'with the services you request and is never disclosed to unauthorized parties.',
  },
  {
    heading: "5. Children's Privacy (COPPA)",
    body:
      'myFuturely is intended for users who are 13 years of age or older. We do not knowingly ' +
      'collect personal information from children under 13. If you believe a child under 13 has ' +
      'created an account, please contact us and we will promptly delete the account and any ' +
      'associated data.',
  },
  {
    heading: '6. Data Security',
    body:
      'We use encryption in transit (HTTPS/TLS) and at rest to protect your data. Passwords ' +
      'are hashed using industry-standard algorithms and are never stored in plain text. Despite ' +
      'these measures, no system is completely secure — please use a strong, unique password for ' +
      'your account.',
  },
  {
    heading: '7. Your Rights',
    body:
      'You may request access to, correction of, or deletion of your personal data at any time ' +
      'by visiting Settings → Account or contacting us at support@myfuturely.ai. Account ' +
      'deletion permanently removes all your data from our systems within 30 days.',
  },
  {
    heading: '8. Google User Data',
    body:
      'This section explains how myFuturely accesses, uses, stores, shares, and deletes Google ' +
      'user data when you choose "Sign in with Google" or connect Google Calendar. What it says ' +
      'about signing in applies the same way to "Sign in with Microsoft". Both are optional: you ' +
      'can create an account with an email address and password, and use myFuturely without ' +
      'connecting Google Calendar.',
  },
  {
    heading: '8.1 Data We Access',
    body:
      'Sign in with Google: we request only the basic scopes "openid", "email", and "profile". ' +
      'Through them we receive your Google account identifier, your email address, and your ' +
      'name. ' +
      'Google Calendar (only if you choose to connect it in Settings): we request the read-only ' +
      'scopes "calendar.events.readonly" and "tasks.readonly". Through them we read the events ' +
      'on your primary Google Calendar from 7 days in the past to 90 days ahead (title, time, ' +
      'location, and description) and the tasks in your default Google Tasks list (title, due ' +
      'date, and whether it is done). We also receive the email address of the Google account ' +
      'you connect. Access is read-only: we never create, change, or delete anything in your ' +
      'Google account. ' +
      'We do not request or access your Gmail, Google Drive, Google Classroom, contacts, files, ' +
      'other calendars, or any other data in your Google account.',
  },
  {
    heading: '8.2 How We Use Google User Data',
    body:
      'We use this data only to: (a) create your myFuturely account and link it to your Google ' +
      'account; (b) sign you in; (c) show your name and email address in your account; (d) send ' +
      'you account emails, such as password resets; and (e) greet you by first name in ' +
      'AI-assisted answers. If you connect Google Calendar, we use your events and tasks only to ' +
      'show them on your myFuturely planner, and the connected email address only to show which ' +
      'Google account is connected. We do not use Google user data for advertising, to build user ' +
      'profiles for any other purpose, or to train artificial intelligence or machine learning ' +
      'models.',
  },
  {
    heading: '8.3 How We Share Google User Data',
    body:
      'We do not sell, rent, or trade Google user data. It is not shared with advertisers or data ' +
      'brokers. It is processed by our hosting and database providers only to run myFuturely. ' +
      'Your first name may be included in requests to our AI model provider (see section 3) so ' +
      'answers can address you; your email address and Google account identifier are never sent ' +
      'to an AI provider. Your Google Calendar events and Google Tasks are never sent to an AI ' +
      'provider, and are shared with no one beyond the hosting and database providers above. We ' +
      'may disclose data if required by law.',
  },
  {
    heading: '8.4 How We Store and Protect Google User Data',
    body:
      'Google user data is stored with your account in our database. It is encrypted in transit ' +
      '(HTTPS/TLS) and at rest, and access is limited to the systems that run myFuturely. The ' +
      'token that lets us read your Google Calendar is additionally encrypted with its own key ' +
      'and is never sent to your browser or device.',
  },
  {
    heading: '8.5 Retention and Deletion',
    body:
      'We keep Google Calendar events only from 30 days in the past onward; older events are ' +
      'deleted automatically. When you disconnect Google Calendar in Settings, we revoke our ' +
      'access with Google and immediately delete the stored token and all synced events and ' +
      'tasks. Other Google user data is kept only for as long as your account exists. You can ' +
      'delete your ' +
      'account at any time in Settings → Account, or ask us to delete your data by emailing ' +
      'support@myfuturely.ai; your data, including all Google user data, is then permanently ' +
      'deleted within 30 days. You can also revoke myFuturely’s access at any time at ' +
      'https://myaccount.google.com/permissions.',
  },
  {
    heading: '8.6 Limited Use',
    body:
      'myFuturely’s use and transfer of information received from Google APIs to any other app ' +
      'will adhere to the Google API Services User Data Policy ' +
      '(https://developers.google.com/terms/api-services-user-data-policy), including the ' +
      'Limited Use requirements.',
  },
  {
    heading: '9. Changes to This Policy',
    body:
      'We may update this Privacy Policy periodically. We will notify you of material changes ' +
      'via email or an in-app notice. Continued use of myFuturely after such notice constitutes ' +
      'acceptance of the updated policy.',
  },
  {
    heading: '10. Contact Us',
    body: 'Questions or concerns? Reach us at support@myfuturely.ai.',
  },
]
