# 0002: Next.js + PostgreSQL + Vercel, not Cloudflare Workers + D1

Context: the first plan used Cloudflare Workers with a D1 database. The target listing (Thirdbridge, Montreal) names React/Next.js, TypeScript, Node, PostgreSQL or MongoDB, Vercel/AWS, Docker and CI pipelines.

Options:
- Cloudflare Workers + D1: fast to ship, but off-stack for the jobs being targeted.
- Next.js + PostgreSQL + Prisma, Docker, GitHub Actions, Vercel: matches the listing; one more moving part (migrations).

Decision: match the target stack. No Kubernetes or Terraform: not needed at this scale.

Consequences: interview relevance up, skills transfer to most full-stack postings. Note for interviews: the Cloudflare pick was made before reading the listing and was corrected after - see docs/ai-log.md.
