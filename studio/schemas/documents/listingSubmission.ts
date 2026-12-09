import { defineField, defineType } from 'sanity';

/**
 * One "List your business" form submission. Created by the site (src/pages/api/list-business.ts), reviewed by the
 * team. Nothing is published from here: approving a listing means creating or editing the `business` document.
 * Answers are read-only so each record matches what the person sent.
 */
export const listingSubmission = defineType({
  name: 'listingSubmission',
  title: 'Listing submission',
  type: 'document',
  fields: [
    defineField({
      name: 'status',
      title: 'Status',
      type: 'string',
      options: {
        list: [
          { title: 'New', value: 'new' },
          { title: 'In review', value: 'review' },
          { title: 'Approved', value: 'approved' },
          { title: 'Declined', value: 'declined' },
        ],
        layout: 'radio',
      },
      initialValue: 'new',
    }),
    defineField({ name: 'businessName', title: 'Business name', type: 'string', readOnly: true }),
    defineField({ name: 'contactName', title: 'Your name', type: 'string', readOnly: true }),
    defineField({ name: 'contactEmail', title: 'Your email', type: 'string', readOnly: true }),
    defineField({ name: 'category', title: 'Category', type: 'string', readOnly: true }),
    defineField({ name: 'knownFor', title: 'Known for', type: 'string', readOnly: true }),
    defineField({ name: 'town', title: 'Town', type: 'string', readOnly: true }),
    defineField({ name: 'noStorefront', title: 'No storefront / we come to you', type: 'boolean', readOnly: true }),
    defineField({ name: 'streetAddress', title: 'Street address', type: 'string', readOnly: true }),
    defineField({ name: 'publicPhone', title: 'Public phone', type: 'string', readOnly: true }),
    defineField({ name: 'hours', title: 'Hours', type: 'text', rows: 8, readOnly: true }),
    defineField({ name: 'howToVisit', title: 'How to visit', type: 'string', readOnly: true }),
    defineField({ name: 'bookingLink', title: 'Booking link', type: 'string', readOnly: true }),
    defineField({ name: 'website', title: 'Website', type: 'string', readOnly: true }),
    defineField({ name: 'businessType', title: 'Business type', type: 'string', readOnly: true }),
    defineField({ name: 'businessTypeOther', title: 'Business type (other)', type: 'string', readOnly: true }),
    defineField({ name: 'about', title: 'About', type: 'text', rows: 5, readOnly: true }),
    defineField({
      name: 'highlights',
      title: 'Tick what applies',
      type: 'array',
      of: [{ type: 'string' }],
      readOnly: true,
    }),
    defineField({
      name: 'offerings',
      title: 'What you offer',
      type: 'array',
      of: [{ type: 'string' }],
      readOnly: true,
    }),
    defineField({ name: 'servicesOffered', title: 'Services offered', type: 'string', readOnly: true }),
    defineField({ name: 'goodToKnow', title: 'Good to know', type: 'string', readOnly: true }),
    defineField({
      name: 'confirmed',
      title: 'Confirmed the info is accurate and the photo is theirs',
      type: 'boolean',
      readOnly: true,
    }),
    defineField({
      name: 'mainPhoto',
      title: 'Main photo',
      type: 'image',
      options: { hotspot: true },
      readOnly: true,
    }),
    defineField({ name: 'submittedAt', title: 'Submitted', type: 'datetime', readOnly: true }),
    defineField({
      name: 'emailStatus',
      title: 'Email to the team',
      type: 'string',
      description: 'If "failed", the submission is still saved here. Reply to the sender from this record.',
      readOnly: true,
      options: {
        list: [
          { title: 'Sent', value: 'sent' },
          { title: 'Failed', value: 'failed' },
        ],
      },
    }),
    defineField({
      name: 'confirmationEmailStatus',
      title: 'Confirmation to the sender',
      type: 'string',
      readOnly: true,
      options: {
        list: [
          { title: 'Sent', value: 'sent' },
          { title: 'Failed', value: 'failed' },
        ],
      },
    }),
    defineField({
      name: 'listing',
      title: 'Matching listing',
      type: 'reference',
      to: [{ type: 'business' }],
      description: 'Set by the team once the listing is approved.',
    }),
    defineField({ name: 'notes', title: 'Team notes', type: 'text', rows: 3 }),
  ],
  orderings: [{ title: 'Newest first', name: 'newest', by: [{ field: 'submittedAt', direction: 'desc' }] }],
  preview: {
    select: { title: 'businessName', subtitle: 'contactEmail', status: 'status' },
    prepare: ({ title, subtitle, status }) => ({
      title: title ?? 'Listing submission',
      subtitle: [status, subtitle].filter(Boolean).join(' · '),
    }),
  },
});
