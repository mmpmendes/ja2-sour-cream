use serde::{Deserialize, Serialize};
use std::str::FromStr;

/// Language of externalized interface strings, independent of the vanilla resource edition.
#[derive(Debug, PartialEq, Eq, Copy, Clone, Serialize, Deserialize, Default)]
#[repr(C)]
pub enum UiLanguage {
    #[default]
    #[serde(rename = "original")]
    Original,
    #[serde(rename = "en")]
    English,
    #[serde(rename = "pt-PT")]
    PortuguesePortugal,
}

impl FromStr for UiLanguage {
    type Err = String;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        match s {
            "original" => Ok(Self::Original),
            "en" => Ok(Self::English),
            "pt-PT" => Ok(Self::PortuguesePortugal),
            _ => Err(format!("Unknown interface language {}", s)),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stable_locale_identifiers() {
        for (locale, value) in [
            ("original", UiLanguage::Original),
            ("en", UiLanguage::English),
            ("pt-PT", UiLanguage::PortuguesePortugal),
        ] {
            assert_eq!(locale.parse(), Ok(value));
            assert_eq!(
                serde_json::to_string(&value).unwrap(),
                format!("\"{}\"", locale)
            );
            assert_eq!(
                serde_json::from_str::<UiLanguage>(&format!("\"{}\"", locale)).unwrap(),
                value
            );
        }
        assert!("pt-BR".parse::<UiLanguage>().is_err());
        assert_eq!(UiLanguage::default(), UiLanguage::Original);
    }
}
