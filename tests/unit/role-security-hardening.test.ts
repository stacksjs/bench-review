import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { NOINDEX_PAGES } from '~/app/Helpers/seoPages'

const projectRoot = join(import.meta.dir, '../..')

async function read(rel: string): Promise<string> {
  return Bun.file(join(projectRoot, rel)).text()
}

describe('Role security hardening — Batch A (client stores, admin gating, UI)', () => {
  test('clearUserScopedStores resets all 9 admin data stores, richtext, and reviews', async () => {
    const authStore = await read('resources/stores/auth.ts')
    for (const storeName of [
      'admin',
      'adminUsers',
      'adminReviews',
      'adminFlags',
      'adminComments',
      'adminCredentials',
      'adminJudges',
      'adminJudgeSubmissions',
      'adminModeration',
      'adminSearchDemand',
      'richtext',
    ]) {
      expect(authStore).toContain(`useStore('${storeName}')`)
    }

    for (const file of [
      'resources/stores/adminUsers.ts',
      'resources/stores/adminReviews.ts',
      'resources/stores/adminFlags.ts',
      'resources/stores/adminComments.ts',
      'resources/stores/adminCredentials.ts',
      'resources/stores/adminJudges.ts',
      'resources/stores/adminJudgeSubmissions.ts',
      'resources/stores/adminModeration.ts',
      'resources/stores/adminSearchDemand.ts',
    ]) {
      const src = await read(file)
      expect(src).toContain('function reset(): void')
      expect(src).toContain('res.status === 401 || res.status === 403')
    }
  })

  test('reviews.resetUserState drops current, non-published rows, user_id, and can_respond_as_judge', async () => {
    const reviewsStore = await read('resources/stores/reviews.ts')
    expect(reviewsStore).toContain('current.set(null)')
    expect(reviewsStore).toContain('can_respond_as_judge: false')
    expect(reviewsStore).toContain('r.status === \'published\'')
  })

  test('RichTextEditor scopes local drafts per user id and exposes clearDraft', async () => {
    const editor = await read('resources/components/Bench/RichTextEditor.stx')
    const form = await read('resources/components/Bench/ReviewForm.stx')
    expect(editor).toContain('bench-review:wysiwyg-draft:u${uid}')
    expect(editor).toContain('clearDraft: (): void => mounted.clearDraft()')
    expect(form).toContain('richtextStore.editor()?.clearDraft?.()')
  })

  test('all 9 admin child components gate fetches on ensureVerified() and cloak content on adminStore.isAdmin', async () => {
    const adminShell = await read('resources/components/Bench/Admin/AdminShell.stx')
    expect(adminShell).toContain('adminStore.ensureVerified()')
    expect(adminShell).toContain('adminStore.fetchMe()')

    for (const comp of [
      'AdminDashboard',
      'UsersTable',
      'ReviewsTable',
      'FlagsTable',
      'JudgesTable',
      'CredentialsTable',
      'CommentsTable',
      'JudgeSubmissionsTable',
      'ModerationLog',
    ]) {
      const src = await read(`resources/components/Bench/Admin/${comp}.stx`)
      expect(src).toContain('adminStore.ensureVerified()')
      expect(src).toContain(':show="adminStore.isAdmin"')
    }
  })

  test('ArticleView gates inline moderation on MFA-verified adminStore.isAdmin and UsersTable drops seeded emails', async () => {
    const article = await read('resources/components/Bench/ArticleView.stx')
    const usersTable = await read('resources/components/Bench/Admin/UsersTable.stx')
    const articleEdit = await read('resources/components/Bench/ArticleEdit.stx')

    expect(article).toContain('adminStore.isAdmin() && !isOwnReview()')
    expect(usersTable).not.toContain('alice@example.com')
    expect(articleEdit).toContain('authStore.requireSignIn()')
    expect(NOINDEX_PAGES).toContain('admin/users.html')
    expect(NOINDEX_PAGES).toContain('admin/login.html')
  })
})

describe('Role security hardening — Batch B (anonymity, takedown, judge/unverified/admin boundaries)', () => {
  test('CommentSubmitAction suppresses actorUserId in notifications for anonymized comments', async () => {
    const src = await read('app/Actions/Reviews/CommentSubmitAction.ts')
    expect(src).toContain('actorUserId: anonymized ? null : Number(userId)')
  })

  test('admin moderation-log and comments endpoints mask anonymized authors', async () => {
    const modLog = await read('app/Actions/Admin/ModerationLogIndexAction.ts')
    const comments = await read('app/Actions/Admin/Comments/CommentIndexAction.ts')
    expect(modLog).toContain('authorRef(')
    expect(modLog).toContain('actor_user_id: null')
    expect(comments).toContain('maskAuthor(')
  })

  test('removed reviews are hidden from MyReviews and cannot be hard-deleted or given photos by author', async () => {
    const myReviews = await read('app/Actions/Me/MyReviewsAction.ts')
    const deleteMy = await read('app/Actions/Me/DeleteMyReviewAction.ts')
    const uploadPhotos = await read('app/Actions/Reviews/UploadReviewPhotosAction.ts')

    expect(myReviews).toContain('r.status !== \'removed\'')
    expect(deleteMy).toContain('existing.status === \'removed\'')
    expect(uploadPhotos).toContain('review.status === \'removed\'')
    expect(uploadPhotos).toContain('isEmailVerified(')
  })

  test('judge responses and public flags require status === published', async () => {
    const judgeResp = await read('app/Actions/Me/SubmitJudgeResponseAction.ts')
    const showRev = await read('app/Actions/Reviews/ShowReviewAction.ts')
    const flagRev = await read('app/Actions/Reviews/FlagReviewAction.ts')

    expect(judgeResp).toContain('review.status !== \'published\'')
    expect(showRev).toContain('review.status === \'published\'')
    expect(flagRev).toContain('review.status !== \'published\'')
  })

  test('email verification, credential reset, admin audit, suspension cleanup, and last-admin self-delete guards exist', async () => {
    const cred = await read('app/Actions/Me/UpdateCredentialClaimAction.ts')
    const api = await read('routes/api.ts')
    const like = await read('app/Actions/Reviews/LikeReviewAction.ts')
    const updateUser = await read('app/Actions/Admin/Users/UpdateUserAction.ts')
    const suspend = await read('app/Actions/Admin/Users/SuspendUserAction.ts')
    const deleteMe = await read('app/Actions/Me/DeleteAccountAction.ts')
    const authMw = await read('app/Middleware/Auth.ts')

    expect(cred).toContain('isEmailVerified(')
    expect(cred).toContain('claimed_judge_id: null')
    expect(api).toContain('bench.me.credentials.update')
    expect(like).toContain('isEmailVerified(')
    expect(updateUser).toContain('patch.email_verified_at = null')
    expect(updateUser).toContain('admin_login_codes')
    expect(updateUser).toContain('logModeration(')
    expect(suspend).toContain('admin_sessions')
    expect(suspend).toContain('admin_login_codes')
    expect(deleteMe).toContain('You are the last admin')
    expect(authMw).toContain('assertSameOriginCookieMutation(request)')
    expect(authMw).not.toContain('session_id')
  })
})
