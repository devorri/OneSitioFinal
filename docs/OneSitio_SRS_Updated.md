# OneSitio: e-Barangay Management and Blockchain Transparency Portal
**Software Requirements Specification (SRS)**  
*Sangguniang Barangay ng Talampas, Bustos, Bulacan*

---

## 1. Introduction

### 1.1 Document Purpose
The purpose of this document is to define the software requirements of OneSitio: e-Barangay Management and Blockchain Transparency Portal. This document describes the functional, non-functional, and external interface requirements of the system and serves as a guide for system analysis, design, development, testing, deployment, and maintenance. It also provides a comprehensive reference for stakeholders, barangay officials, developers, and evaluators in understanding the features, constraints, security controls, and expected behavior of the system.

### 1.2 Product Scope
OneSitio: e-Barangay Management and Blockchain Transparency Portal is a web-based e-governance platform designed to modernize barangay services and promote transparency in local governance for Barangay Talampas, Bustos, Bulacan. The system allows verified residents aged fifteen (15) years and older—as well as heads of households filing on behalf of dependents—to submit online requests for barangay documents such as Barangay Clearances, Certificates of Residency, Certificates of Indigency, and Barangay Business Clearances without the need to personally queue at the barangay hall.

The platform provides secure user registration via email/password or Google OAuth, client-side Optical Character Recognition (OCR) ID scanning, live selfie capture, AI-assisted ID authenticity and face-match screening, digital payment processing through PayMongo (GCash, Maya, QR Ph, and card) alongside walk-in cash receipt recording, and administrative tools for managing resident dossiers, document fees, transaction logs, barangay announcements, editable barangay settings and FAQs, and a resident community concerns helpdesk.

In addition, inspired by the Citizen Access and Disclosure of Expenditures for National Accountability (CADENA) Act (Senate Bill No. 1506), the system utilizes a tamper-evident SHA-256 hash-chained ledger to record barangay fund allocations, revenue collections, disbursements, and project updates. Through a public transparency dashboard featuring interactive OpenStreetMap/Leaflet maps with 300-meter geofence rings, geotagged construction photos, an independent DPWH Verifier portal, and anonymous citizen project reporting, residents and oversight agencies can monitor infrastructure progress and verify financial integrity, thereby strengthening accountability and public trust.

The system aims to reduce paper-based processes, minimize transaction delays, improve service accessibility, deter ghost or anomalous infrastructure projects, and increase transparency in the management of local government resources.

### 1.3 Definitions, Acronyms, and Abbreviations
| Term / Acronym | Definition |
|---|---|
| **CADENA Act** | Citizen Access and Disclosure of Expenditures for National Accountability (Senate Bill No. 1506), the transparency concept inspiring OneSitio. |
| **DPWH** | Department of Public Works and Highways; external verifier role reviewing geotagged barangay infrastructure projects. |
| **EXIF** | Exchangeable Image File Format; metadata embedded in photos used to extract GPS latitude/longitude coordinates. |
| **FAQ** | Frequently Asked Questions displayed dynamically on the public home page. |
| **GPS** | Global Positioning System; used to geotag project sites, construction photos, citizen reports, and community concerns. |
| **HTTPS / TLS** | Hypertext Transfer Protocol Secure / Transport Layer Security; encrypts all data in transit. |
| **OAuth 2.0** | Open Authorization protocol used for Google sign-in. |
| **OCR** | Optical Character Recognition; client-side text extraction from valid IDs using Tesseract.js. |
| **PayMongo** | Philippine payment gateway supporting GCash, Maya, QR Ph, and Credit/Debit Card checkout. |
| **QR Code** | Quick Response code embedded in document verification summaries and QR Ph payment flows. |
| **RA 10173** | Republic Act No. 10173, the Data Privacy Act of 2012 of the Philippines. |
| **RBAC** | Role-Based Access Control restricting routes and operations by user role. |
| **RLS** | Row-Level Security enforced directly in PostgreSQL/Supabase to isolate records at the database layer. |
| **SHA-256** | Secure Hash Algorithm 256-bit used to link sequential blocks in the tamper-evident transparency ledger. |
| **SLA** | Service Level Agreement; expected processing turnaround indicators for document requests. |
| **SRS** | Software Requirements Specification. |

### 1.4 References
- Republic Act No. 10173 — Data Privacy Act of 2012 (Philippines) and its Implementing Rules and Regulations.
- Senate Bill No. 1506 — Citizen Access and Disclosure of Expenditures for National Accountability (CADENA) Act (conceptual inspiration; OneSitio is an independent academic/capstone project not affiliated with or endorsed by the Senate).
- ISO/IEC/IEEE 29148:2018 — Systems and Software Engineering — Life Cycle Processes — Requirements Engineering.
- Supabase Documentation (PostgreSQL, Auth, Row-Level Security, Storage, Realtime, Edge Functions).
- PayMongo API Documentation (Checkout Sessions and Webhooks).

## 2. Overall Description

### 2.1 Product Perspective
OneSitio is a standalone, cloud-hosted web application built as a single-page application (React 19, TypeScript, and Vite) deployed on Netlify and backed by Supabase (PostgreSQL database with Row-Level Security, Authentication, Private/Public Storage buckets, Realtime subscriptions, and Deno Edge Functions). It integrates with PayMongo for online payments, Google Gemini Vision for AI-assisted ID authenticity screening, Tesseract.js for in-browser OCR extraction, OpenStreetMap and Leaflet for interactive geospatial mapping, Google OAuth for social login, and EmailJS for transactional email notifications.

### 2.2 User Classes and Characteristics
| User Role | Responsibilities & Access Scope |
|---|---|
| **Public Visitor (Unauthenticated)** | Can view the home page, barangay announcements, hall hours, FAQs, public transparency dashboard, SHA-256 ledger chain verification, public infrastructure projects and interactive maps, and track a document request using its reference code. |
| **Resident** | Verified or unverified resident of Barangay Talampas (age 15+). Can register, upload valid ID and selfie, manage household dependents (if household head), request documents once verified, pay online via PayMongo, download/view receipts, file anonymous project anomaly reports, report community concerns with photo and GPS, and receive real-time notifications. |
| **Barangay Secretary** | Barangay staff role responsible for reviewing resident ID/selfie submissions (with OCR & AI screening cues), approving or rejecting verification, reviewing and processing document requests, posting announcements, and managing community concerns. |
| **Barangay Treasurer** | Barangay staff role responsible for monitoring online PayMongo payments, recording walk-in cash payments at the Barangay Hall, viewing financial transaction records, and managing ledger allocations and disbursements. |
| **Punong Barangay (Captain)** | Executive barangay official with full staff visibility, signatory designation on barangay certificates, project oversight, role promotion privileges, and access to summary reports and dynamic barangay settings. |
| **System Administrator** | Full administrative authority over resident dossiers, role assignments (including Staff and DPWH roles), complete audit/transaction logs, document catalog and fee configuration, editable barangay settings and FAQs, and the global demo date/time simulation clock. |
| **DPWH Verifier** | Isolated external oversight role (/dpwh portal) responsible for reviewing barangay infrastructure projects, inspecting geotagged construction photos against the 300 m project geofence on interactive maps, recording official DPWH verification verdicts, and reviewing anonymous citizen project reports. |

### 2.3 Operating Environment
- Client-Side: Modern evergreen web browsers (Google Chrome, Microsoft Edge, Mozilla Firefox, Apple Safari) on desktop, laptop, tablet, and smartphone devices with camera/file upload and optional GPS access.
- Frontend Hosting: Netlify static CDN with SPA routing fallback (netlify.toml) and immutable asset caching.
- Backend & Database: Supabase managed PostgreSQL 15+ with pgcrypto (SHA-256), GoTrue Authentication, Supabase Storage, Supabase Realtime WebSockets, and Deno Edge Functions.

### 2.4 Design and Implementation Constraints
- Compliance with the Data Privacy Act of 2012 (RA 10173): explicit consent capture prior to account registration and strict protection of government IDs, selfies, and personal records via private Storage buckets and short-lived signed URLs.
- Server-Side Integrity: Critical business rules (role changes, verification status transitions, locked identity fields, cash payment recording, and SHA-256 ledger block chaining) must be enforced inside PostgreSQL triggers, RLS policies, and SECURITY DEFINER functions—never solely in frontend code.
- Free/Low-Cost Public Mapping: Interactive maps must use OpenStreetMap and Leaflet without requiring proprietary paid map API keys.
- Secret Isolation: Sensitive provider keys (PayMongo secret key, Gemini API key, Supabase service role key) must reside strictly in Supabase Edge Function secrets and never be exposed in frontend environment variables.

### 2.5 Assumptions and Dependencies
- Residents have access to an internet-connected smartphone or computer and an active email address (or Google account).
- Barangay Talampas staff and DPWH verifiers have designated accounts promoted by an Administrator.
- External third-party services (Supabase, PayMongo, EmailJS, Google Gemini API, and OpenStreetMap tile servers) remain operational and reachable over HTTPS.

## 3. Specific Requirements

### 3.1 Functional Requirements

#### 3.1.1 Account Registration and Management
- **REQ001.** The resident shall be able to create a OneSitio account using an email address and password.
- **REQ002.** The resident shall be able to register and sign in using a Google account (OAuth 2.0).
- **REQ003.** The resident shall be able to log in to the system using registered credentials or select from remembered recent accounts on the device, with a 1-minute lockout after 3 consecutive wrong passwords.
- **REQ005.** The resident shall be able to recover and reset a forgotten password via a secure email reset link.
- **REQ006.** The resident shall be able to confirm their email address through a verification callback handler supporting implicit hash tokens, PKCE codes, and OTP token hashes, with an option to resend expired verification links.
- **REQ007.** The system shall require residents to review and accept the Data Privacy Notice (RA 10173) and Terms and Conditions before completing registration, recording the consent timestamp and version.
- **REQ008.** The system shall enforce resident eligibility rules during registration, including a minimum age of fifteen (15) years, valid Philippine mobile number formatting, and standardized Barangay Talampas address entry (House No. and Purok).
- **REQ009.** The system shall automatically generate a unique resident code (RES-TAL-YYYY-NNNN) for every registered resident profile.
- **REQ010.** The resident shall be able to update editable account details (such as contact information, civil status, and address) and upload a profile photo.
- **REQ011.** The system shall direct social-login accounts with incomplete personal details to complete their profile before accessing protected resident services.

#### 3.1.2 Resident Verification and AI Authenticity Management
- **REQ012.** The resident shall be able to upload a photo of a valid government-issued identification card (or School ID for eligible minors aged 15–17).
- **REQ013.** The system shall extract resident information (name, birth date, ID number, ID type, and address) from uploaded identification cards using client-side OCR technology (Tesseract.js) and flag detected mismatches.
- **REQ014.** The resident shall be able to review, correct, and confirm extracted personal information during registration.
- **REQ015.** The resident shall be able to capture a live selfie using their device camera or upload a selfie photo for identity verification.
- **REQ016.** When email confirmation delays session creation, the system shall temporarily queue the resident's ID and selfie in browser storage and automatically submit them upon email confirmation in the same browser.
- **REQ017.** The system shall provide an AI-assisted ID authenticity, tampering, and face-match check (powered by a server-side Gemini Vision Edge Function) that evaluates the uploaded ID and selfie and records structured verification findings for staff review.
- **REQ018.** The barangay secretary and authorized staff shall be able to review resident verification submissions, including the full Resident Dossier (personal details, ID image, selfie, OCR output, AI screening report, household members, requests, and payment history).
- **REQ019.** The barangay secretary and authorized staff shall be able to approve or reject resident verification requests, with a mandatory explanation note when returning or rejecting a submission.
- **REQ020.** The system shall enforce server-side locking of verified or pending identity fields (name and birth date) so residents cannot alter verified identity details after approval or while under review.
- **REQ021.** The system shall restrict residents from submitting document requests or community concerns until their account verification status is approved (verified).

#### 3.1.3 Household and Document Request Management
- **REQ022.** The verified resident shall be able to request a Barangay Clearance.
- **REQ023.** The verified resident shall be able to request a Certificate of Residency.
- **REQ024.** The verified resident shall be able to request a Certificate of Indigency (automatically fee-waived / free).
- **REQ025.** The verified resident shall be able to request a Barangay Business Clearance.
- **REQ026.** A resident designated as Head of Household shall be able to add, view, and manage qualified household dependents (name, relationship, and birth date).
- **REQ027.** The head of household shall be able to submit document requests on behalf of registered household dependents.
- **REQ028.** The barangay secretary and authorized staff shall be able to review submitted document requests and inspect requester verification and eligibility details.
- **REQ029.** The barangay secretary and authorized staff shall be able to move document requests through the processing lifecycle (Pending, Under Review, Approved, Ready for Pickup, Released, or Rejected) with status notes.
- **REQ030.** The resident shall be able to cancel a pending document request prior to completion.
- **REQ031.** The system shall display Service Level Agreement (SLA) turnaround indicators to help residents and staff monitor processing timeliness.
- **REQ032.** The system shall generate printable document summaries incorporating dynamic Barangay Hall details, official signatories (Punong Barangay and Barangay Secretary), and a scannable QR verification code.
- **REQ033.** The system administrator shall be able to manage the document catalog, including updating document fees, processing times, requirements, and active availability without code changes.

#### 3.1.4 Request Tracking Management
- **REQ034.** The system shall automatically generate a unique reference code for each submitted document request.
- **REQ035.** Both authenticated residents and unauthenticated public visitors shall be able to track the status of a document request using its reference code.
- **REQ036.** The system shall display the current status, payment status, and visual progress stepper of a document request.
- **REQ037.** The system shall maintain and display a chronological audit trail of status change events and staff notes for each document request.

#### 3.1.5 Payment Management
- **REQ038.** The verified resident shall be able to pay applicable document processing fees online once a request is approved.
- **REQ039.** The system shall support Philippine digital payment methods—including GCash, Maya, QR Ph, and Credit/Debit Card—through PayMongo Checkout Sessions.
- **REQ040.** The system shall verify and finalize online payments securely via server-side PayMongo Webhooks and record payment transactions in the database.
- **REQ041.** The system shall automatically waive payment requirements for free documents such as the Certificate of Indigency.
- **REQ042.** The barangay treasurer and authorized staff shall be able to record walk-in cash payments received at the Barangay Hall and generate an official receipt reference.
- **REQ043.** The resident shall be able to view payment confirmations, payment method details, timestamps, and printable receipts.
- **REQ044.** The barangay treasurer and system administrator shall be able to view, filter by date range, and export (CSV) complete payment transaction records.

#### 3.1.6 Financial Transparency Management
- **REQ045.** The resident and public visitors shall be able to access the public Transparency Dashboard without logging in.
- **REQ046.** The resident and public visitors shall be able to view barangay fund summaries across the General Fund, Development Fund, and Digital Revenue.
- **REQ047.** The resident and public visitors shall be able to view barangay fund allocations and revenue collections.
- **REQ048.** The resident and public visitors shall be able to view barangay expenditures and project disbursements.
- **REQ049.** The resident and public visitors shall be able to view the complete chronological ledger of recorded financial transactions.
- **REQ050.** The resident and public visitors shall be able to view cryptographic SHA-256 transaction hash values and previous-block links associated with each ledger entry.
- **REQ051.** The resident and public visitors shall be able to trigger an automated chain-integrity check to confirm that no historical ledger records have been altered or tampered with.

#### 3.1.7 Project Monitoring, Interactive Maps, and DPWH Verification
- **REQ052.** The resident and public visitors shall be able to view barangay infrastructure projects, including project descriptions, locations, budgets, contractor information, progress percentages, and statuses (Proposed, Ongoing, or Completed).
- **REQ053.** The system shall display interactive OpenStreetMap/Leaflet maps on the public Transparency page, Project Detail page, Staff Project Workspace, and DPWH Review page showing project site pins and geotagged evidence locations.
- **REQ054.** The system shall render a 300-meter radius geofence ring around each project site on the interactive map to visually support anti-ghost-project verification.
- **REQ055.** Authorized barangay staff shall be able to create and update barangay projects, set project GPS coordinates, upload official project documents, and upload geotagged construction progress photos.
- **REQ056.** The system shall automatically extract EXIF GPS coordinates and timestamps from uploaded construction photos and verify their proximity to the declared project site.
- **REQ057.** The system shall provide a dedicated, isolated DPWH Verifier portal (/dpwh) allowing DPWH personnel to review barangay projects, inspect geotagged photos and project documents on the interactive map, and submit formal verification verdicts (Verified, Flagged, or Needs Info) with remarks.
- **REQ058.** The resident shall be able to submit citizen project anomaly or suspected ghost-project reports with descriptions, optional photos, and GPS coordinates while keeping the reporter's identity anonymous to barangay staff and DPWH reviewers.
- **REQ059.** Barangay staff and DPWH verifiers shall be able to review, investigate, and post official status updates and responses to citizen project reports, while the submitting resident can track responses under My Reports.

#### 3.1.8 Blockchain Ledger Management
- **REQ060.** The system shall automatically record fund allocation transactions in a tamper-evident SHA-256 hash-chained ledger.
- **REQ061.** The system shall automatically record document payment collections and expenditure/disbursement transactions in the hash-chained ledger.
- **REQ062.** The system shall record significant project updates and DPWH verification entries in the hash-chained ledger.
- **REQ063.** The system shall compute and store a SHA-256 block hash linking each new ledger block to the previous block's hash, preventing undetected retroactive modification.
- **REQ064.** The system shall maintain an append-only, chronologically numbered history of all ledger blocks (Block #1 onward).
- **REQ065.** Authorized barangay staff (Treasurer/Captain/Admin) shall be able to record manual fund allocations, disbursements, and adjustments into the ledger with required descriptions and amounts.

#### 3.1.9 Barangay Announcements and Advisories Management
- **REQ066.** Authorized barangay staff shall be able to create, edit, categorize (General, Advisory, Emergency, Event, Health, or Assistance/Ayuda), pin, set optional expiry dates, publish/unpublish, and delete barangay announcements.
- **REQ067.** Published, non-expired announcements shall appear dynamically in real time on the public Home page and the Resident Dashboard, with pinned items prioritized at the top.
- **REQ068.** Publishing a new announcement shall automatically broadcast an in-app notification to all registered residents.
- **REQ069.** The system shall automatically hide expired announcements from public and resident feeds once their expiry date passes.

#### 3.1.10 Resident Community Concerns and Helpdesk Management
- **REQ070.** The verified resident shall be able to report non-project neighborhood issues (such as busted streetlights, clogged drainage, garbage collection, road hazards, peace and order, health, or other concerns) with category, priority (Low, Normal, Urgent), purok, landmark description, compressed photo upload, and GPS pin.
- **REQ071.** The system shall automatically generate a unique concern ticket code (CON-NNNN) for every reported community concern.
- **REQ072.** The resident shall be able to view all their submitted community concerns, inspect attached photos and GPS maps, and read official barangay staff responses.
- **REQ073.** Authorized barangay staff shall be able to view, filter (by status, purok, or search term), inspect photo/map evidence, update ticket status (Open, In Progress, Resolved, Closed), post official responses, and remove spam/invalid tickets.
- **REQ074.** The system shall automatically notify barangay staff when a new concern is filed and notify the submitting resident whenever staff updates the concern status or posts a response.

#### 3.1.11 Notifications, Administration, and Dynamic Barangay Settings
- **REQ075.** The system shall provide a real-time in-app Notification Bell for Residents, Barangay Staff/Administrators, and DPWH Verifiers delivering instant alerts for ID verification decisions, document request updates, payments, DPWH project reviews, citizen reports, announcements, and community concerns.
- **REQ076.** Users shall be able to mark individual notifications or all notifications as read and click any notification to navigate directly to the relevant record.
- **REQ077.** The system shall send transactional email notifications via EmailJS (when configured) to residents and administrators for major account, document, payment, and concern events.
- **REQ078.** The system administrator and authorized staff shall be able to access a unified Logs & Reports dashboard featuring summary analytics, Purok breakdowns, complete cross-module transaction audit logs, date-range filtering, printable views, and CSV exports.
- **REQ079.** The Punong Barangay and System Administrator shall be able to assign or update user roles (Resident, Secretary, Treasurer, Captain, Admin, DPWH) from a resident's dossier.
- **REQ080.** Authorized barangay staff shall be able to edit Dynamic Barangay Settings and Home page FAQs (Barangay Council name, Hall address, office hours and open/close schedule, contact phone/email, Punong Barangay, Secretary, and Treasurer names, and FAQ entries) with real-time updates across the portal without code deployment.
- **REQ081.** Authorized barangay staff and DPWH verifiers shall be able to operate a global Date & Time Simulation Clock for testing and demonstrating SLA timelines, office-hour indicators, and announcement expirations while preserving valid SHA-256 ledger hashes.

### 3.2 Non-Functional Requirements

#### 3.2.1 Operational Requirements
- **NFR001.** The system shall operate reliably through modern evergreen web browsers (Chrome, Edge, Firefox, Safari) without requiring browser plugins.
- **NFR002.** The system shall be fully responsive and accessible across desktop computers, laptops, tablets, and mobile smartphones.
- **NFR003.** The system shall be available twenty-four (24) hours per day, seven (7) days per week, except during scheduled maintenance.
- **NFR004.** The system shall require an active internet connection for authentication, database transactions, map tiles, and online payments.
- **NFR005.** The system shall support graceful degradation when optional integrations (such as EmailJS or Gemini AI screening) are unconfigured, ensuring core barangay workflows continue uninterrupted.

#### 3.2.2 Performance Requirements
- **NFR006.** The system shall display standard application pages within five (5) seconds under normal broadband or mobile network conditions.
- **NFR007.** The system shall support multiple concurrent users (residents, barangay staff, DPWH verifiers, and public visitors) accessing the system simultaneously.
- **NFR008.** The system shall perform client-side OCR identification scanning and image compression within a reasonable response time while providing visible loading progress.
- **NFR009.** The system shall process and reflect online payment confirmations within one (1) minute after successful PayMongo checkout completion.
- **NFR010.** The system shall return public and resident request-tracking results within five (5) seconds after submission of a valid reference code.
- **NFR011.** The system shall optimize static imagery (WebP/lazy loading) and automatically compress resident-uploaded photos client-side to minimize bandwidth consumption and storage load.

#### 3.2.3 Security and Privacy Requirements
- **NFR012.** The system shall require user authentication before granting access to any protected resident, staff, administrative, or DPWH resources.
- **NFR013.** The system shall implement strict Role-Based Access Control (RBAC) across Residents, Barangay Secretaries, Barangay Treasurers, Punong Barangay (Captain), System Administrators, and DPWH Verifiers, keeping DPWH access strictly isolated from resident PII and barangay staff controls.
- **NFR014.** The system shall enforce PostgreSQL Row-Level Security (RLS) policies on all database tables so data isolation is guaranteed at the database layer.
- **NFR015.** The system shall encrypt all sensitive user information, credentials, and payment communications during transmission using HTTPS/TLS.
- **NFR016.** The system shall store sensitive uploaded files (valid IDs, selfies, and community concern photos) in private Storage buckets accessible only through short-lived, authenticated signed URLs.
- **NFR017.** The system shall protect sensitive API credentials (PayMongo secret key, Gemini API key, Supabase service role key) strictly within server-side Edge Function secrets and never expose them in client-side code.
- **NFR018.** The system shall maintain comprehensive audit logs of significant system activities (verifications, request status transitions, payments, ledger blocks, and DPWH reviews).
- **NFR019.** The system shall manage user session tokens securely with automatic token refresh and clean session expiration/termination upon sign-out or inactivity timeout.

#### 3.2.4 Reliability, Data Integrity, and Maintainability Requirements
- **NFR020.** The system shall guarantee cryptographic tamper-evidence of financial records via sequential SHA-256 hash chaining verifiable on demand.
- **NFR021.** The system shall enforce database-level constraints, idempotent SQL migrations, and server-side triggers to prevent invalid state transitions or forged verification/payment records.
- **NFR022.** The system shall allow non-technical barangay administrators to update barangay signatories, office hours, FAQs, document fees, and announcements dynamically through the UI without modifying source code.

#### 3.2.5 Cultural, Political, and Governance Requirements
- **NFR023.** The system shall support both English and Filipino (Tagalog/Taglish) interface text to ensure accessibility for Barangay Talampas residents.
- **NFR024.** The system shall comply with the Data Privacy Act of 2012 (Republic Act No. 10173), including explicit consent collection, purpose transparency, and protection of resident personal data.
- **NFR025.** The system shall support transparency, citizen participation, and anti-ghost-project accountability practices in local Philippine governance aligned with the principles of the CADENA Act (SB 1506).
- **NFR026.** The system shall present public financial data, budgets, ledger blocks, and infrastructure maps in a clear, plain-language format understandable to ordinary residents.

## 4. External Interface Requirements

### 4.1 User Interfaces
- **Public Portal:** Bilingual landing page (Home), live Barangay Hall Open/Closed status, Announcements feed, Request Tracker, Public Transparency Ledger, Infrastructure Projects with interactive Leaflet maps, and FAQs.
- **Resident Portal (/app):** Overview dashboard with verification status and announcements, Document Request wizard, My Requests & Payment/Receipt view, Household Dependents manager, Community Concerns helpdesk, My Project Reports, and Profile & ID verification page.
- **Barangay Staff & Admin Portal (/staff):** Staff dashboard, Residents & AI-assisted Verification queue, Resident Full Dossier, Document Requests processor, Financial Transparency Ledger manager, Projects workspace with geotagged photo manager, Citizen Project Reports desk, Community Concerns desk, Announcements manager, and Admin Logs, Reports, Document Fee & Dynamic Settings panel.
- **DPWH Verifier Portal (/dpwh):** Dedicated oversight dashboard, Project Review workspace with interactive 300 m geofence map and evidence checklist, and Citizen Reports review queue.

### 4.2 Software and Third-Party Service Interfaces
- **Supabase Platform:** PostgreSQL database (PostgREST API), GoTrue Auth (Email/Password, Google OAuth), Supabase Storage (private/public buckets), Supabase Realtime (WebSocket subscriptions), and Deno Edge Functions.
- **PayMongo API:** Checkout Session creation (paymongo-checkout Edge Function) and signed Webhook event verification (paymongo-webhook Edge Function) for GCash, Maya, QR Ph, and Card payments.
- **Google Gemini Vision API:** Server-side Edge Function (ai-verify-id) using the @google/genai SDK to inspect resident ID authenticity, tampering indicators, and selfie face-match.
- **OpenStreetMap & Leaflet:** Client-side geospatial mapping library rendering public OpenStreetMap tiles, site markers, geotagged photo pins, and 300 m verification rings.
- **Tesseract.js:** Client-side OCR engine running locally in the browser to extract identity fields from uploaded IDs without sending raw IDs to external OCR servers.
- **EmailJS:** Client-triggered transactional email notification service for resident and administrator alerts.

### 4.3 Communications Interfaces
- All frontend-to-backend and third-party API communications shall use HTTPS (TLS 1.2+) with JSON payloads.
- Real-time updates for notifications, announcements, settings, and concerns shall communicate over secure WebSockets (WSS) via Supabase Realtime.
- External payment confirmations shall be received via HTTPS POST webhooks verified with cryptographic PayMongo webhook signatures.
