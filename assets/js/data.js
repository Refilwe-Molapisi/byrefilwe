/* Public content catalogue.
 *
 * These records are the local fallback while the Supabase backend is not yet
 * connected. Every audio file is a clearly labelled PLACEHOLDER tone track,
 * generated so the signature player renders a genuine waveform. Replace the
 * files in /audio and the entries below (or connect Supabase and manage
 * samples from the administrator dashboard).
 */

export const PLACEHOLDER_NOTE = 'Placeholder recording. Final audio will replace this track.';

export const CATEGORIES = [
  { slug: 'commercial', name: 'Commercial' },
  { slug: 'corporate', name: 'Corporate' },
  { slug: 'educational', name: 'Educational' },
  { slug: 'documentary', name: 'Documentary' },
  { slug: 'ivr', name: 'IVR' },
  { slug: 'other', name: 'Other creative work' }
];

export const SAMPLES = [
  {
    id: 'placeholder-showreel',
    title: 'Showreel',
    slug: 'showreel',
    category: 'commercial',
    description: 'A full-length placeholder showreel intended to demonstrate range across commercial, corporate and narrative reads once final studio audio is in place.',
    src: '/audio/refilwe-showreel-placeholder.wav',
    duration: 15.5,
    featured: true
  },
  {
    id: 'placeholder-commercial',
    title: 'Retail brand spot',
    slug: 'retail-brand-spot',
    category: 'commercial',
    description: 'Placeholder track in the style of a bright retail or online video spot. Awaiting the final commercial recording.',
    src: '/audio/commercial-placeholder.wav',
    duration: 9.5,
    featured: true
  },
  {
    id: 'placeholder-documentary',
    title: 'Documentary opening',
    slug: 'documentary-opening',
    category: 'documentary',
    description: 'Placeholder track in the style of a documentary opening narration. Awaiting the final documentary recording.',
    src: '/audio/documentary-placeholder.wav',
    duration: 12.5,
    featured: true
  },
  {
    id: 'placeholder-corporate',
    title: 'Corporate narration excerpt',
    slug: 'corporate-narration-excerpt',
    category: 'corporate',
    description: 'Placeholder track in the style of a steady corporate presentation. Awaiting the final corporate recording.',
    src: '/audio/corporate-placeholder.wav',
    duration: 11.5,
    featured: false
  },
  {
    id: 'placeholder-educational',
    title: 'E-learning module excerpt',
    slug: 'elearning-module-excerpt',
    category: 'educational',
    description: 'Placeholder track in the style of a paced e-learning module. Awaiting the final educational recording.',
    src: '/audio/educational-placeholder.wav',
    duration: 10.5,
    featured: false
  },
  {
    id: 'placeholder-ivr',
    title: 'Telephone greeting and menu',
    slug: 'telephone-greeting-menu',
    category: 'ivr',
    description: 'Placeholder track in the style of a telephone greeting and menu prompt. Awaiting the final IVR recording.',
    src: '/audio/ivr-placeholder.wav',
    duration: 7.5,
    featured: false
  },
  {
    id: 'placeholder-creative',
    title: 'Creative and character work',
    slug: 'creative-character-work',
    category: 'other',
    description: 'Placeholder track in the style of creative and characterful work outside the standard categories. Awaiting the final creative recording.',
    src: '/audio/creative-placeholder.wav',
    duration: 9.5,
    featured: false
  }
];

export const SERVICES = [
  {
    num: '01',
    slug: 'commercial',
    title: 'Commercial and advertising voiceovers',
    description: 'Spots and campaigns for radio, television, online video and social media. The read is matched to the energy of the brand, from bright and conversational to assured and premium, and delivered in the formats your editors need.',
    applications: ['Radio and TV spots', 'Online video ads', 'Social media campaigns', 'Retail announcements'],
    sample: 'placeholder-commercial',
    enquiryType: 'Commercial or advertising'
  },
  {
    num: '02',
    slug: 'corporate',
    title: 'Corporate narration',
    description: 'Company presentations, explainer videos, annual report summaries and internal communications, delivered with clarity and a steady, credible tone that keeps audiences attentive without sounding cold.',
    applications: ['Explainer videos', 'Company presentations', 'Internal communications', 'Annual and investor reports'],
    sample: 'placeholder-corporate',
    enquiryType: 'Corporate narration'
  },
  {
    num: '03',
    slug: 'educational',
    title: 'E-learning and educational narration',
    description: 'Course modules, tutorials and instructional content paced for comprehension. Long scripts are read with consistent energy from the first slide to the last, so learners stay with the material.',
    applications: ['Online courses', 'Training modules', 'Tutorial videos', 'Language and literacy content'],
    sample: 'placeholder-educational',
    enquiryType: 'E-learning or educational'
  },
  {
    num: '04',
    slug: 'documentary',
    title: 'Documentary and storytelling narration',
    description: 'Narration for documentaries, branded films and long form stories. This work needs warmth, patience and authority in the right measure, shifting naturally between intimate moments and wider narrative sweep.',
    applications: ['Documentary series', 'Branded films', 'Podcast and audio stories', 'Museum and exhibition guides'],
    sample: 'placeholder-documentary',
    enquiryType: 'Documentary or storytelling'
  },
  {
    num: '05',
    slug: 'ivr',
    title: 'IVR and telephone recordings',
    description: 'Greetings, menus, on hold messaging and voicemail recordings that sound calm, competent and welcoming. Supplied as individual files named to your switchboard conventions for easy loading.',
    applications: ['Main greetings', 'Menu and routing prompts', 'On hold messaging', 'Voicemail greetings'],
    sample: 'placeholder-ivr',
    enquiryType: 'IVR or telephone'
  }
];

export const PRODUCTS = [
  {
    title: 'Business audio kit',
    description: 'A packaged set of on hold messages, greetings and short company narrations that a small business can load and use immediately.',
    price: 'To be confirmed',
    licence: 'Single business licence',
    status: 'In preparation',
    preview: 'placeholder-corporate'
  },
  {
    title: 'Telephone and IVR pack',
    description: 'A collection of standard greetings, menu prompts and on hold messages, recorded and named for straightforward switchboard loading.',
    price: 'To be confirmed',
    licence: 'Single business licence',
    status: 'In preparation',
    preview: 'placeholder-ivr'
  },
  {
    title: 'Creator intro kit',
    description: 'Short intro and outro recordings for podcasts, videos and social content, recorded to order against a short creative brief.',
    price: 'To be confirmed',
    licence: 'Personal creator licence',
    status: 'In preparation',
    preview: 'placeholder-creative'
  }
];

export function sampleById(id) {
  return SAMPLES.find((s) => s.id === id) || null;
}

export function categoryCounts() {
  const counts = {};
  CATEGORIES.forEach((c) => { counts[c.slug] = 0; });
  SAMPLES.forEach((s) => { counts[s.category] = (counts[s.category] || 0) + 1; });
  return counts;
}
