import { defineField, defineType } from 'sanity';

/**
 * One "Update your business" form submission. Created by the site (src/pages/api/update-business.ts), reviewed by
 * the team. Nothing on the site changes from here: the team makes the update on the listing.
 */
export const businessUpdate = defineType({
  name: 'businessUpdate',
  title: 'Business update',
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
          { title: 'Completed', value: 'completed' },
          { title: 'Declined', value: 'declined' },
        ],
        layout: 'radio',
      },
      initialValue: 'new',
    }),
    defineField({ name: 'businessName', title: 'Business name', type: 'string', readOnly: true }),
    defineField({ name: 'contactName', title: 'Your name', type: 'string', readOnly: true }),
    defineField({ name: 'contactEmail', title: 'Your email', type: 'string', readOnly: true }),
    defineField({ name: 'changes', title: 'What to change', type: 'text', rows: 8, readOnly: true }),
    defineField({
      name: 'photos',
      title: 'Photos',
      type: 'array',
      of: [{ type: 'image', options: { hotspot: true } }],
      readOnly: true,
    }),
    defineField({ name: 'submittedAt', title: 'Submitted', type: 'datetime', readOnly: true }),
    defineField({
      name: 'emailStatus',
      title: 'Email to the team',
      type: 'string',
      description: 'If "failed", the update is still saved here. Reply to the sender from this record.',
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
      description: 'Set by the team once the update is matched to a listing.',
    }),
    defineField({ name: 'notes', title: 'Team notes', type: 'text', rows: 3 }),
  ],
  orderings: [{ title: 'Newest first', name: 'newest', by: [{ field: 'submittedAt', direction: 'desc' }] }],
  preview: {
    select: { title: 'businessName', subtitle: 'contactEmail', status: 'status' },
    prepare: ({ title, subtitle, status }) => ({
      title: title ?? 'Business update',
      subtitle: [status, subtitle].filter(Boolean).join(' · '),
    }),
  },
});
