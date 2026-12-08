// Refilwe Edge Function: submit-enquiry
//
// Receives a multipart form submission (enquiry fields plus optional
// attachments), validates everything server side, stores the enquiry,
// uploads attachments into the private enquiry-attachments bucket and sends
// the owner notification and the visitor confirmation through Resend.
//
// Deploy: supabase functions deploy submit-enquiry --no-verify-jwt
// Secrets: RESEND_API_KEY, OWNER_EMAIL, FROM_EMAIL (optional)
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { renderEmail, sendEmail } from '../_shared/email.ts';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type'
};

const MAX_FILES = 3;
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const ALLOWED_EXTENSIONS = ['pdf', 'doc', 'docx', 'txt', 'rtf', 'md', 'mp3', 'wav', 'm4a', 'aac', 'ogg'];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' }
  });
}

function str(form: FormData, key: string, max = 5000): string {
  const raw = form.get(key);
  if (raw === null || typeof raw === 'string') {
    return String(raw ?? '').trim().slice(0, max);
  }
  return '';
}

function sanitizeFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() || 'file';
  return base.replace(/[^a-zA-Z0-9._-]+/g, '-').slice(0, 120) || 'file';
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { status: 204, headers: CORS_HEADERS });
  }
  if (req.method !== 'POST') {
    return json({ ok: false, error: 'Method not allowed.' }, 405);
  }

  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    { auth: { persistSession: false } }
  );

  try {
    const form = await req.formData();
    const source = str(form, 'source', 20) === 'contact' ? 'contact' : 'work_with_me';
    const fullName = str(form, 'fullName', 120);
    const email = str(form, 'email', 200);
    const fieldErrors: Record<string, string> = {};

    if (!fullName) fieldErrors.fullName = 'A name is required.';
    if (!email || !EMAIL_RE.test(email)) fieldErrors.email = 'A valid email address is required.';

    const organisation = str(form, 'organisation', 200);
    const projectType = str(form, 'projectType', 120);
    const projectDescription = str(form, 'projectDescription', 8000);
    const scriptAvailable = str(form, 'scriptAvailable', 60);
    const intendedUsage = str(form, 'intendedUsage', 120);
    const estimatedWordCountRaw = str(form, 'estimatedWordCount', 10);
    const estimatedDuration = str(form, 'estimatedDuration', 60);
    const preferredDeliveryDate = str(form, 'preferredDeliveryDate', 10);
    const additionalInformation = str(form, 'additionalInformation', 5000);
    const message = str(form, 'message', 5000);

    const estimatedWordCount = estimatedWordCountRaw === ''
      ? null
      : (Number.isFinite(Number(estimatedWordCountRaw)) ? Math.max(0, Math.floor(Number(estimatedWordCountRaw))) : null);

    if (source === 'work_with_me') {
      if (!projectType) fieldErrors.projectType = 'A project type is required.';
      if (!projectDescription) fieldErrors.projectDescription = 'A project description is required.';
      if (!scriptAvailable) fieldErrors.scriptAvailable = 'Script availability is required.';
      if (!intendedUsage) fieldErrors.intendedUsage = 'Intended usage is required.';
    } else {
      if (!message) fieldErrors.message = 'A short message is required.';
    }

    if (preferredDeliveryDate && !/^\d{4}-\d{2}-\d{2}$/.test(preferredDeliveryDate)) {
      fieldErrors.preferredDeliveryDate = 'Use the date picker to choose a valid date.';
    }

    if (Object.keys(fieldErrors).length > 0) {
      return json({ ok: false, error: 'Some fields need attention before the enquiry can be sent.', fieldErrors }, 400);
    }

    const attachments = form.getAll('attachments').filter((v): v is File => v instanceof File && v.size > 0);
    if (attachments.length > MAX_FILES) {
      return json({ ok: false, error: `A maximum of ${MAX_FILES} attachments is allowed.` }, 400);
    }
    for (const file of attachments) {
      const ext = (file.name.split('.').pop() || '').toLowerCase();
      if (!ALLOWED_EXTENSIONS.includes(ext)) {
        return json({ ok: false, error: `"${sanitizeFileName(file.name)}" is not a supported file type.` }, 400);
      }
      if (file.size > MAX_FILE_BYTES) {
        return json({ ok: false, error: `"${sanitizeFileName(file.name)}" is larger than 10 MB.` }, 400);
      }
    }

    const enquiryRow: Record<string, unknown> = {
      full_name: fullName,
      email,
      organisation: organisation || null,
      project_type: source === 'work_with_me' ? projectType : 'Contact message',
      project_description: source === 'work_with_me' ? projectDescription : message,
      script_available: scriptAvailable || null,
      estimated_word_count: estimatedWordCount,
      estimated_duration: estimatedDuration || null,
      intended_usage: intendedUsage || null,
      preferred_delivery_date: preferredDeliveryDate || null,
      additional_information: additionalInformation || null,
      source
    };

    const { data: enquiry, error: insertError } = await supabase
      .from('enquiries')
      .insert(enquiryRow)
      .select('id, reference_number')
      .single();

    if (insertError || !enquiry) {
      console.error('Enquiry insert failed', insertError);
      return json({ ok: false, error: 'The enquiry could not be saved. Please try again in a moment.' }, 500);
    }

    const uploadedPaths: string[] = [];
    try {
      for (const file of attachments) {
        const path = `${enquiry.id}/${Date.now()}-${sanitizeFileName(file.name)}`;
        const bytes = await file.arrayBuffer();
        const { error: uploadError } = await supabase.storage
          .from('enquiry-attachments')
          .upload(path, bytes, { contentType: file.type || 'application/octet-stream' });
        if (uploadError) throw uploadError;
        uploadedPaths.push(path);
        const { error: attachError } = await supabase.from('enquiry_attachments').insert({
          enquiry_id: enquiry.id,
          file_name: sanitizeFileName(file.name),
          storage_path: path,
          file_type: file.type || null,
          file_size: file.size
        });
        if (attachError) throw attachError;
      }
    } catch (attachFailure) {
      console.error('Attachment handling failed', attachFailure);
      /* Roll back completely: never half store an enquiry. */
      await supabase.from('enquiries').delete().eq('id', enquiry.id);
      if (uploadedPaths.length > 0) {
        await supabase.storage.from('enquiry-attachments').remove(uploadedPaths);
      }
      return json({ ok: false, error: 'An attachment could not be stored. The enquiry was not submitted, please try again.' }, 500);
    }

    /* Emails: notification to the owner, confirmation to the visitor. */
    const resendKey = Deno.env.get('RESEND_API_KEY');
    const ownerEmail = Deno.env.get('OWNER_EMAIL');
    const fromEmail = Deno.env.get('FROM_EMAIL') || 'Refilwe Voice Over <onboarding@resend.dev>';
    let emailError: string | null = null;

    if (resendKey) {
      try {
        const summaryRows: Array<[string, string]> = [
          ['Name', fullName],
          ['Email', email],
          ['Organisation', organisation || 'Not provided'],
          ['Project type', enquiryRow.project_type as string],
          ['Script', scriptAvailable || 'Not stated'],
          ['Estimated length', [estimatedWordCount ? `${estimatedWordCount} words` : '', estimatedDuration].filter(Boolean).join(' or ') || 'Not stated'],
          ['Intended usage', intendedUsage || 'Not stated'],
          ['Preferred delivery', preferredDeliveryDate || 'Not stated'],
          ['Attachments', `${attachments.length} file(s)`]
        ];
        if (source === 'work_with_me') {
          summaryRows.push(['Description', projectDescription.slice(0, 800)]);
        }
        if (additionalInformation) {
          summaryRows.push(['Additional information', additionalInformation.slice(0, 800)]);
        }

        const owner = renderEmail({
          heading: 'New enquiry received',
          intro: `A new ${source === 'contact' ? 'contact message' : 'project enquiry'} has arrived through the website. Reference ${enquiry.reference_number}.`,
          rows: summaryRows,
          closing: 'Open the administration dashboard to review the full enquiry and respond.'
        });
        if (ownerEmail) {
          await sendEmail(resendKey, {
            from: fromEmail,
            to: ownerEmail,
            subject: `New enquiry ${enquiry.reference_number} ${source === 'contact' ? '(contact)' : `(${projectType})`}`,
            html: owner.html,
            text: owner.text
          });
        }

        const confirmation = renderEmail({
          heading: 'Thank you for your enquiry',
          intro: 'Your enquiry has been received and will be reviewed with care. A considered response will follow once the details have been read.',
          rows: [['Name', fullName], ['Project type', String(enquiryRow.project_type)]],
          closing: 'This is an acknowledgement, not an automated quote. Please keep this email for your records.',
          reference: enquiry.reference_number
        });
        await sendEmail(resendKey, {
          from: fromEmail,
          to: email,
          subject: `Enquiry received, reference ${enquiry.reference_number}`,
          html: confirmation.html,
          text: confirmation.text
        });
      } catch (mailFailure) {
        /* The enquiry is safely stored; email problems are reported to the
         * owner in the logs but never block the visitor. */
        emailError = String(mailFailure);
        console.error('Email delivery failed', mailFailure);
      }
    } else {
      emailError = 'RESEND_API_KEY is not configured.';
      console.warn('RESEND_API_KEY is not set; emails were skipped.');
    }

    return json({ ok: true, reference: enquiry.reference_number, id: enquiry.id, emailError });
  } catch (err) {
    console.error('submit-enquiry error', err);
    return json({ ok: false, error: 'The enquiry could not be submitted. Please try again in a moment.' }, 500);
  }
});
