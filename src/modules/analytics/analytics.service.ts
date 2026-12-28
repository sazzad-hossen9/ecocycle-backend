import analyticsRepository, {
  type AdminAnalyticsOverviewDTO,
} from "./analytics.repository.ts";

const getAdminOverview = async (
  months: number
): Promise<AdminAnalyticsOverviewDTO> =>
  analyticsRepository.getAdminOverview(months);

export default {
  getAdminOverview,
};
