// Server-only transport. Call only after durable editorial approval and delivery reservation.
// No route, token storage, automatic retry or authorization policy is provided here.
export const LINKEDIN_POST_LIMIT = 3000;
const USERINFO = 'https://api.linkedin.com/v2/userinfo';
const POSTS = 'https://api.linkedin.com/v2/ugcPosts';
const MEMBER = /^[A-Za-z0-9_-]{1,128}$/;
const POST = /^urn:li:(?:share|ugcPost):[0-9]{1,32}$/;
const result = (state, code, httpStatus = null) => ({ state, code, httpStatus });

export function createLinkedInPublisher({ enabled = false, fetchImpl } = {}) {
  return Object.freeze({
    async publish({ accessToken, expectedMemberId, text } = {}) {
      if (enabled !== true || typeof fetchImpl !== 'function') return result('NOT_SENT', 'LINKEDIN_DISABLED');
      if (typeof accessToken !== 'string' || !accessToken || /\s|[\x00-\x1f\x7f]/.test(accessToken) || accessToken.length > 16384 ||
          typeof expectedMemberId !== 'string' || !MEMBER.test(expectedMemberId) ||
          typeof text !== 'string' || !text.trim() || text.length > LINKEDIN_POST_LIMIT || text.includes('\0')) {
        return result('NOT_SENT', 'LINKEDIN_INVALID_INPUT');
      }
      const auth = { Authorization: `Bearer ${accessToken}` };
      let identity;
      try {
        const res = await fetchImpl(USERINFO, { method: 'GET', headers: auth, redirect: 'error', signal: AbortSignal.timeout(15000) });
        if (res.status !== 200) return result('NOT_SENT', 'LINKEDIN_IDENTITY_REJECTED', res.status);
        identity = await res.json();
      } catch { return result('NOT_SENT', 'LINKEDIN_IDENTITY_UNAVAILABLE'); }
      if (identity?.sub !== expectedMemberId) return result('NOT_SENT', 'LINKEDIN_MEMBER_MISMATCH');
      const payload = {
        author: `urn:li:person:${expectedMemberId}`, lifecycleState: 'PUBLISHED',
        specificContent: { 'com.linkedin.ugc.ShareContent': { shareCommentary: { text }, shareMediaCategory: 'NONE' } },
        visibility: { 'com.linkedin.ugc.MemberNetworkVisibility': 'PUBLIC' }
      };
      let res;
      try {
        res = await fetchImpl(POSTS, { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json', 'X-Restli-Protocol-Version': '2.0.0' },
          body: JSON.stringify(payload), redirect: 'error', signal: AbortSignal.timeout(25000) });
      } catch { return result('UNCERTAIN', 'LINKEDIN_DELIVERY_UNCERTAIN'); }
      // Never retry here. A durable caller must reconcile ambiguous outcomes manually.
      if ([400, 401, 403, 404, 422, 429].includes(res.status)) return result('REJECTED', 'LINKEDIN_PROVIDER_REJECTED', res.status);
      if (res.status !== 201) return result('UNCERTAIN', 'LINKEDIN_DELIVERY_UNCERTAIN', res.status);
      let postId;
      try { postId = res.headers.get('x-restli-id'); }
      catch { return result('UNCERTAIN', 'LINKEDIN_POST_ID_UNCONFIRMED', 201); }
      if (!POST.test(postId ?? '')) return result('UNCERTAIN', 'LINKEDIN_POST_ID_UNCONFIRMED', 201);
      return { ...result('PUBLISHED', 'LINKEDIN_PUBLISHED', 201), postId, url: `https://www.linkedin.com/feed/update/${postId}/` };
    }
  });
}
