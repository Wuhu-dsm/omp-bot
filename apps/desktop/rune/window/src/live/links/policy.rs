use rune_url::{Host, Url};

#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct Address(pub(super) Url);

impl Address {
    pub(super) fn parse(raw: &str) -> Option<Self> {
        let (scheme, rest) = raw.split_once("://")?;
        if !(scheme.eq_ignore_ascii_case("http") || scheme.eq_ignore_ascii_case("https"))
            || raw.chars().any(|c| {
                c.is_control()
                    || c.is_whitespace()
                    || matches!(c, '\\' | '"' | '<' | '>' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
            })
        {
            return None;
        }
        let authority = rest.split(['/', '?', '#']).next()?;
        if authority.is_empty() || authority.contains('@') {
            return None;
        }
        let url = Url::parse(raw).ok()?;
        if !url.username().is_empty()
            || url.password().is_some()
            || url.query_pairs().any(|(key, _)| {
                [
                    "access_token",
                    "refresh_token",
                    "id_token",
                    "api_key",
                    "apikey",
                    "password",
                    "secret",
                ]
                .iter()
                .any(|name| key.eq_ignore_ascii_case(name))
            })
        {
            return None;
        }
        let public_host = match url.host()? {
            Host::Domain(host) => {
                let host = host.trim_end_matches('.');
                host.is_ascii()
                    && host.contains('.')
                    && !host.ends_with(".localhost")
                    && !host.ends_with(".local")
                    && !host.ends_with(".internal")
                    && !host.ends_with(".home.arpa")
            }
            Host::Ipv4(ip) => {
                let [a, b, _, _] = ip.octets();
                a != 0
                    && a < 224
                    && !(a == 100 && (64..=127).contains(&b))
                    && !ip.is_loopback()
                    && !ip.is_private()
                    && !ip.is_link_local()
            }
            // Public unicast only. This excludes mapped IPv4, loopback, ULA and link-local.
            Host::Ipv6(ip) => ip.segments()[0] & 0xe000 == 0x2000,
        };
        public_host.then_some(Self(url))
    }

    pub(super) fn as_str(&self) -> &str {
        self.0.as_str()
    }
}


pub(crate) fn allowed(url: &str) -> bool {
    Address::parse(url).is_some()
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Link {
    pub(super) address: Address,
    pub(super) title: String,
}

impl Link {
    #[cfg(test)]
    pub(in crate::live) fn url(&self) -> &str {
        self.address.as_str()
    }
}
