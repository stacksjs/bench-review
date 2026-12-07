import { route } from '@stacksjs/router'

/**
 * This file is the entry point for your application's Buddy routes.
 * The routes defined here are automatically registered. Last but
 * not least, beware when deleting these pre-configured routes.
 *
 * @see https://stacksjs.com/docs/routing
 */

route.get('/versions', 'Actions/Buddy/VersionsAction') // your-domain.com/api/buddy/versions

// Admin-dashboard backends, under /api/buddy/* so the same auth gate that
// protects the rest of the buddy admin surface applies.
//
// `/commands` and `/jobs` used to be listed here too. Their actions
// (Actions/Buddy/CommandsAction, Actions/Buddy/JobsListAction) existed only in
// the vendored framework defaults from stacks 0.70 and are not part of
// @stacksjs/defaults 0.75, where the dashboard reads jobs through
// /api/dashboard/jobs instead. Nothing in this app called either route.
route.post('/jobs/{id}/retry', 'Actions/Buddy/JobRetryAction')
route.post('/jobs/{id}/cancel', 'Actions/Buddy/JobCancelAction')
route.get('/schedule', 'Actions/Buddy/ScheduleListAction')
