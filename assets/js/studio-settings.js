/* Refilwe studio settings used by quotations, PDFs and client emails.
 *
 * This file is the single place to configure how the studio presents itself
 * on commercial documents. Nothing here is a legal or company fact: leave a
 * value empty and it is simply omitted from documents. Do not add company
 * registration numbers, VAT numbers or banking details unless they are real
 * and verified.
 */
window.REFILWE_STUDIO = {
  studioName: 'Refilwe Voice Over',
  preparedBy: 'Refilwe',

  /* Contact details printed on quotations. Empty values are omitted. */
  contactEmail: '',
  contactPhone: '',
  website: '',

  /* Editable default clause texts. Review and adjust to the studio's real
     commercial practice before sending quotations to clients. */
  paymentTerms: 'A deposit of the stated percentage confirms the booking and reserves studio time. The balance is payable on final delivery of the audio files, before publication or broadcast where agreed. Please use the quotation reference as the payment reference.',
  revisionTerms: 'Two rounds of reasonable revisions within 14 days of delivery are included, covering read direction and minor audio edits. Script rewrites after recording and additional usage are quoted separately.',
  usageLicenceSummary: 'The quotation covers the usage described in the enquiry: the agreed media, territory and period. Additional media, territories or periods are quoted separately before recording.',

  /* Document defaults. */
  defaultCurrency: 'ZAR',
  defaultDepositPercentage: 50,
  defaultValidityDays: 14
};
