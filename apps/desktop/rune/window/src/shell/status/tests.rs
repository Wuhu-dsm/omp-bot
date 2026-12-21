use super::*;

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn overflow_consumes_headroom_without_showing_negative_space() {
        let data =
            Context::read(&json!({"used": 101, "limit":100, "threshold":85, "categories":[]}))
                .unwrap();
        assert_eq!(data.free(), 0);
        assert_eq!(percent(data.used, data.limit), "101.0%");
        assert_eq!(
            data.areas()
                .find(|(area, _)| *area == Area::Unclassified)
                .unwrap()
                .1,
            101
        );
    }

    #[test]
    fn new_empty_snapshot_clears_previous_usage_and_branch() {
        let mut view = View::default();
        view.update(
            &json!({"context":{"used":50,"limit":100},"rate":22.5,"location":{"branch":"main"}}),
        );
        assert_eq!(view.context_fraction(), Some(0.5));
        assert_eq!(view.branch(), Some("main"));
        view.update(&Value::Null);
        assert_eq!(view.context_fraction(), None);
        assert_eq!(view.rate(), None);
        assert!(!view.show_location());
    }

    #[test]
    fn weekly_quota_is_not_borrowed_from_another_model() {
        let mut view = View::default();
        view.update(&json!({
            "active":{"provider":"local","model":"b"},
            "quotas":[{"provider":"local","model":"a","windows":[{"label":"7 days","weekly":true,"remaining":0.4}]}]
        }));
        assert!(view.active_quota().is_none());
        assert_eq!(view.quotas[0].windows[0].remaining, 0.4);
    }

    #[test]
    fn working_sets_do_not_mislabel_missing_host_or_helper_as_client() {
        let mut sample = Resources::default();
        sample.update(&json!({"rows":[[1,"desktop",10],[2,"window",15],[3,"helper",7]]}));
        assert_eq!(sample.client, Some(25));
        assert_eq!(sample.host, None);
        assert_eq!(sample.total(), Some(32));
    }
}
