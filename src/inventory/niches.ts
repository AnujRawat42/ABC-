export const NICHES = [
  "SaaS/Software", "AI", "Tech", "Marketing/SEO", "Business", "Finance", "Crypto/Web3", "Real Estate",
  "Health", "Fitness", "Lifestyle", "Fashion/Beauty", "Travel", "Food", "Home/Garden", "Parenting",
  "Pets", "Education", "Career", "News/General", "Entertainment", "Gaming", "Sports", "Automotive",
  "Legal", "Gambling", "CBD/Cannabis", "Multi-niche",
] as const;
export type Niche = (typeof NICHES)[number];
