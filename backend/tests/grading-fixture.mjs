// Injected only by isolated integration tests. No credentials or external requests.
export function fixtureGrader() {
  const mock = async (job) => {
    mock.calls.push(job.action);
    if (job.action !== "grade") return { configured: true };
    if (mock.next) {
      const fn = mock.next;
      mock.next = undefined;
      return fn(job);
    }
    return {
      scores: job.criteria.map(({ id, points }) => ({
        id,
        awarded: points * 0.75,
      })),
    };
  };
  mock.calls = [];
  return mock;
}
