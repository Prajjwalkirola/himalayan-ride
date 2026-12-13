export const adminSections = [
  {
    slug: '',
    title: 'Overview',
    description:
      'Review waiting requests and the calendar here after owner sign-in is available.',
  },
  {
    slug: 'login',
    title: 'Owner sign-in',
    description:
      'Authentication will be connected before the owner interface is published.',
  },
  {
    slug: 'bookings',
    title: 'Bookings',
    description:
      'Booking filters, manual requests and status actions will appear here.',
  },
  {
    slug: 'bookings/preview',
    title: 'Booking details',
    description:
      'Trip details, quotations and booking history will appear here.',
  },
  {
    slug: 'calendar',
    title: 'Calendar',
    description:
      'Confirmed trips, maintenance windows and owner blocks will appear here.',
  },
  {
    slug: 'inquiries',
    title: 'Inquiries',
    description: 'Customer inquiries will appear here.',
  },
  {
    slug: 'vehicles',
    title: 'Vehicles',
    description: 'Manage verified seating, luggage and vehicle details here.',
  },
  {
    slug: 'routes',
    title: 'Routes',
    description: 'Manage route content here.',
  },
  {
    slug: 'services',
    title: 'Services',
    description: 'Manage service content here.',
  },
  {
    slug: 'testimonials',
    title: 'Testimonials',
    description: 'Review owner-approved customer feedback here.',
  },
  {
    slug: 'settings',
    title: 'Settings',
    description: 'Manage business contact and operational settings here.',
  },
  {
    slug: 'notifications',
    title: 'Notifications',
    description: 'Delivery status and retries will appear here.',
  },
] as const;
