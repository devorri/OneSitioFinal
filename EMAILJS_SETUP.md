# EmailJS Setup Guide (Resident & Staff Email Notifications)

OneSitio supports automatic **EmailJS** notifications alongside in-app real-time notifications — with **one universal template** covering:
- Resident ID submitted, verified, or returned (with staff notes)
- New document request confirmation (with `REQ-####` reference code)
- Document request status updates (`Under review`, `Approved — ready to pay`, `Ready for pickup`, `Released`, `Rejected`)
- Payment receipts (online PayMongo & Barangay Hall cash)
- Optional Barangay Staff / Admin email alerts whenever a resident submits an ID, files a request, or completes an online payment

## 1. Create an EmailJS Service
1. Sign in to [EmailJS Dashboard](https://dashboard.emailjs.com/).
2. Go to **Email Services → Add New Service** (Gmail, Outlook, etc.) and connect your sender email.
3. Copy the **Service ID** (e.g. `service_abc123`).

## 2. Create ONE Universal Template
1. Go to **Email Templates → Create New Template**.
2. Set the template header fields:
   - **To Email**: `{{to_email}}`
   - **Subject**: `{{subject}}`
   - **From Name**: `OneSitio · Barangay Talampas`
3. Paste this body (HTML mode or plain editor):
   ```html
   <div style="font-family: Arial, sans-serif; max-width: 560px; margin: 0 auto; color: #111827;">
     <p style="font-size: 12px; text-transform: uppercase; letter-spacing: 0.08em; color: #1f4fb3; font-weight: 700;">
       OneSitio · {{barangay_name}}
     </p>
     <h2 style="margin: 8px 0 12px; font-size: 20px;">{{title}}</h2>
     <p>Hi {{to_name}},</p>
     <p style="line-height: 1.6;">{{message}}</p>
     <table style="width: 100%; border-collapse: collapse; margin: 16px 0; font-size: 14px;">
       <tr>
         <td style="padding: 8px 0; color: #6b7280; border-top: 1px solid #e5e7eb;">Reference</td>
         <td style="padding: 8px 0; font-weight: 600; border-top: 1px solid #e5e7eb;">{{reference_code}}</td>
       </tr>
       <tr>
         <td style="padding: 8px 0; color: #6b7280; border-top: 1px solid #e5e7eb;">Status</td>
         <td style="padding: 8px 0; font-weight: 600; border-top: 1px solid #e5e7eb;">{{status}}</td>
       </tr>
       <tr>
         <td style="padding: 8px 0; color: #6b7280; border-top: 1px solid #e5e7eb;">Date &amp; Time</td>
         <td style="padding: 8px 0; border-top: 1px solid #e5e7eb;">{{sent_at}}</td>
       </tr>
     </table>
     <p style="margin: 20px 0;">
       <a href="{{action_url}}" style="display: inline-block; background: #1f4fb3; color: #ffffff; text-decoration: none; padding: 10px 18px; border-radius: 999px; font-weight: 600;">
         Open OneSitio
       </a>
     </p>
     <p style="font-size: 12px; color: #6b7280;">
       {{barangay_name}} · Monday–Friday, 8:00 AM – 5:00 PM
     </p>
   </div>
   ```
4. Save and copy the **Template ID** (e.g. `template_xyz789`).

## 3. Copy Your Public Key & Add to `.env`
1. Go to **Account → General → Public Key** and copy it.
2. Add these lines to your local `.env` file (and to **Netlify → Site configuration → Environment variables** when deploying):
   ```env
   VITE_EMAILJS_SERVICE_ID=service_xxxxxxx
   VITE_EMAILJS_TEMPLATE_ID=template_xxxxxxx
   VITE_EMAILJS_PUBLIC_KEY=xxxxxxxxxxxxxxx
   VITE_EMAILJS_ADMIN_EMAIL=barangay.talampas@example.com
   ```
3. Restart `npm run dev`.

## 4. Test Inside Admin Portal
Log in as Staff/Admin → **Logs & reports** (`/staff/logs`) → click **Send test email** in the EmailJS status bar!
