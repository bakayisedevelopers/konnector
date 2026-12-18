import React from 'react';
import { X } from 'lucide-react';

interface LegalModalProps {
  docType: 'privacy' | 'terms' | null;
  onClose: () => void;
}

const privacySections = [
  {
    title: '1. Who is responsible for the information',
    text: 'For a business workspace’s contacts and customer conversations, the business using that workspace decides why and how those records are used and is generally the responsible party under South Africa’s Protection of Personal Information Act, 4 of 2013 (POPIA). Konnector processes those records to provide the service and on the workspace’s instructions. Bakayise/Konnector’s service operator is responsible for account, security, support, and billing information used to operate the service. Bakayise Central manages the shared Bakayise account identity.',
  },
  {
    title: '2. Information processed',
    text: 'This can include account identifiers and profile details supplied by Bakayise Central (such as name, email address, phone number, and profile image); workspace names and settings; member identities and roles; contact names, phone numbers, consent and opt-out records; message content, timestamps, delivery states, and conversation history; template content and provider status; API and webhook configuration, security events, and audit records; and billing account, usage, transaction reference, and limited card display information. Bakayise Central handles the shared account credentials; Konnector does not receive your password or Google password. Do not submit personal information that is not needed for your messaging purpose.',
  },
  {
    title: '3. Why information is used',
    text: 'Information is used to authenticate users, apply workspace permissions, route WhatsApp messages and webhooks, maintain contact and conversation records, run customer-configured deterministic reply rules against incoming text messages, enforce recipient consent and Meta messaging rules, protect the service, provide support, calculate usage charges, process payments, and meet applicable legal obligations. Konnector does not use workspace message content to advertise to the message recipients or train a conversational AI model.',
  },
  {
    title: '4. Data choices and POPIA rights',
    text: 'You can manage your shared profile in Bakayise Central. Workspace members can maintain workspace contacts and consent records, and workspace administrators control access to business data. Under POPIA, a data subject may request access to or correction of personal information, ask for deletion or destruction where applicable, object to certain processing, withdraw consent where processing relies on consent, and complain to the Information Regulator. A WhatsApp recipient should first contact the business that sent the message; workspace account holders can contact the Konnector service operator through the Bakayise Contact page for Konnector account or service requests. Requests are verified before action, and legal or security obligations may require some records to be retained.',
  },
  {
    title: '5. Consent and recipient selection',
    text: 'Workspace customers choose which contacts they add and are responsible for collecting and recording a lawful basis and required WhatsApp opt-in before messaging. Konnector provides consent and opt-out controls and applies them to messaging operations. Keep contact information accurate, honor opt-outs promptly, and do not upload purchased lists or information about people who have not agreed to receive the relevant communications.',
  },
  {
    title: '6. Service providers and cross-border processing',
    text: 'To operate Konnector, information may be processed by Google Firebase and Google Cloud hosting, authentication, database, storage, and task services; Meta for WhatsApp message delivery and webhooks; and Paystack for card entry and payments. These providers may process information in countries outside South Africa. Konnector uses provider and contractual safeguards appropriate to the service, and workspace customers must provide any notices and obtain any permissions required for their use of these services.',
  },
  {
    title: '7. Payment information',
    text: 'Paystack collects and processes full card details. Konnector does not store a full card number or CVV. Konnector stores Paystack’s reusable authorization reference for recurring PAYG charges, plus limited details used to display a saved card (for example brand and last four digits), customer and transaction references, invoice records, and message usage. A card setup starts a R1 verification transaction; after a successful verification Konnector requests a refund. The time for a refund to appear depends on Paystack and the card issuer. Payment and accounting records may be retained as required for reconciliation, fraud prevention, and legal obligations.',
  },
  {
    title: '8. Retention and deletion',
    text: 'Workspace message retention is configured in days, with a default of 365 days and supported values from 7 to 3650 days. The scheduled expiry sweep is currently configured as a dry run by default; records identified as expired are not automatically deleted unless the service operator enables deletion. A verified workspace owner can submit a workspace deletion request, which is processed asynchronously and removes workspace records and workspace-scoped stored media. Some transaction, security, backup, or legally required records may remain for the period needed for those purposes. A data subject request does not automatically erase the workspace’s records; the responsible workspace business must assess and respond to it.',
  },
  {
    title: '9. Security and incidents',
    text: 'Konnector uses workspace membership checks, role-based access, server-side handling of provider credentials, hashed API keys, webhook signature checks, and security logging. These controls reduce risk but cannot guarantee that any internet service is risk-free. If a security compromise affects personal information, the service operator and workspace responsible party will assess it and notify affected parties and the Information Regulator as required by POPIA.',
  },
  {
    title: '10. Children and sensitive information',
    text: 'A workspace may contain information about a child if the business has a lawful reason to use it. The workspace responsible party must follow POPIA requirements for children’s information, obtain any required prior authorization, and apply appropriate safeguards. Avoid sending special personal information through Konnector unless its use is lawful and necessary.',
  },
  {
    title: '11. Updates and questions',
    text: 'This notice describes Konnector’s current product behavior and may be updated when the service or law changes. Workspace administrators should keep their own privacy notices accurate and make them available to the people whose information they process.',
  },
];

const termsSections = [
  {
    title: '1. Account and workspace access',
    text: 'Sign in through your Bakayise Central account. Konnector workspace membership and roles determine which business data and operations you can access. Keep account credentials and API keys secure, give each team member an appropriate role, and promptly remove access that is no longer needed.',
  },
  {
    title: '2. Konnector service',
    text: 'The customer console currently supports WhatsApp Business Cloud API workspaces, contacts and consent records, approved templates, a Messages inbox, workspace-scoped API keys, webhooks, deterministic workspace-scoped WhatsApp reply automations, and PAYG billing. WhatsApp connection onboarding and Meta Embedded Signup are limited to authorized workspaces. Other channels and conversational AI features are not currently offered in the customer console.',
  },
  {
    title: '3. Your data and instructions',
    text: 'You retain your rights in the business and recipient information you submit. You authorize Konnector to process it as needed to provide messaging, inbox, API, security, support, and billing functions. You are responsible for having an appropriate lawful basis, providing required privacy notices, responding to data subject requests, keeping records accurate, and selecting only the information needed for your use case.',
  },
  {
    title: '4. WhatsApp messaging rules',
    text: 'You must obtain and retain the recipient opt-in required for your WhatsApp messages, honor opt-outs, review and maintain any automated reply rules you enable, use approved templates when required outside Meta’s 24-hour customer service window, and comply with WhatsApp Business Messaging and Commerce policies and applicable law. You may not send unlawful, deceptive, harassing, or unsolicited bulk messages, or use Konnector to bypass Meta restrictions. Meta may reject, pause, or disable templates, numbers, or accounts.',
  },
  {
    title: '5. PAYG pricing and billing',
    text: 'Konnector’s current metered rates are R0.08 per inbound WhatsApp message and R0.16 per outbound WhatsApp message, in South African rand. Usage is summarized monthly and charged to the Paystack payment method attached to the billing account covering the workspace. One billing account can cover multiple workspaces. A card setup starts a R1 verification transaction and Konnector requests a refund after successful verification; card issuers determine when the refund appears. Paystack processes payment details. Meta may impose separate fees or charges under its own terms. The billing page shows usage, invoices, and outstanding amounts. If payment fails or an amount remains overdue, messaging may be paused until billing is brought up to date. Rates and service rules may change with notice through the product.',
  },
  {
    title: '6. API keys, webhooks, and security',
    text: 'Create and use API keys only for the workspace and purpose intended. Store keys on trusted servers, never in public repositories or browser code, and rotate or revoke exposed keys. Use HTTPS endpoints you control for webhooks and verify Konnector signatures. Do not probe, interfere with, or attempt to access another workspace or the underlying infrastructure.',
  },
  {
    title: '7. Third-party services and availability',
    text: 'WhatsApp delivery depends on Meta and network providers. Payments depend on Paystack and card issuers. Konnector does not control those services, their availability, review decisions, or independent terms. We may suspend an operation to protect users, comply with law, enforce workspace access, or respond to provider restrictions.',
  },
  {
    title: '8. Retention, deletion, and ending access',
    text: 'Workspace retention settings and deletion requests are described in the Privacy Notice. Workspace deletion is restricted to a verified owner and is processed asynchronously after explicit confirmation. Closing a user session does not automatically delete workspace data or cancel outstanding billing obligations. Outstanding usage and payment amounts remain payable.',
  },
  {
    title: '9. Changes and acceptable use',
    text: 'Use Konnector only for lawful business communications and respect recipient rights. We may update these terms as the product changes. Continued use after an update takes effect constitutes acceptance of the revised terms where permitted by law; if you do not agree, stop using the affected service and arrange workspace data handling with its owner.',
  },
];

export function LegalModal({ docType, onClose }: LegalModalProps) {
  if (!docType) return null;
  const sections = docType === 'privacy' ? privacySections : termsSections;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4" role="presentation">
      <section role="dialog" aria-modal="true" aria-labelledby="legal-title" className="w-full max-w-3xl max-h-[88vh] flex flex-col bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xl">
        <header className="flex items-center justify-between gap-4 px-6 py-4 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h2 id="legal-title" className="text-lg font-semibold text-slate-900 dark:text-slate-100">{docType === 'privacy' ? 'Privacy Notice' : 'Terms of Service and PAYG Billing'}</h2>
            <p className="mt-1 text-xs text-slate-500">Konnector · South Africa · POPIA information and service terms</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close policy" className="p-2 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"><X className="w-4 h-4" /></button>
        </header>

        <div className="p-6 overflow-y-auto space-y-5 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
          <p className="rounded-lg border border-lime-200 bg-lime-50 p-3 text-xs leading-5 text-slate-700 dark:border-lime-900 dark:bg-lime-950/30 dark:text-slate-300">
            {docType === 'privacy'
              ? 'This notice describes current Konnector data flows. Your business remains responsible for deciding how it uses the personal information in its workspace and for giving recipients the notices required by law.'
              : 'These terms explain the current Konnector messaging, usage billing, workspace, and data responsibilities.'}
          </p>
          {sections.map((section) => <section key={section.title} className="space-y-1.5"><h3 className="font-semibold text-slate-900 dark:text-slate-100">{section.title}</h3><p>{section.text}</p></section>)}
          {docType === 'privacy' && <p className="text-xs">Konnector service and privacy requests: <a href="https://bakayise.com/contact" target="_blank" rel="noreferrer" className="font-medium text-emerald-700 underline dark:text-lime-400">bakayise.com/contact</a>.</p>}
          {docType === 'privacy' && <p className="text-xs">A data subject may also contact the South African Information Regulator via <a href="https://inforegulator.org.za" target="_blank" rel="noreferrer" className="font-medium text-emerald-700 underline dark:text-lime-400">inforegulator.org.za</a>.</p>}
        </div>

        <footer className="px-6 py-4 border-t border-slate-200 dark:border-slate-800 flex justify-end">
          <button type="button" onClick={onClose} className="px-4 py-2 text-sm font-semibold rounded-lg bg-lime-400 text-slate-950 hover:bg-lime-300 transition-colors">Close</button>
        </footer>
      </section>
    </div>
  );
}
