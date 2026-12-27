// Answers of GET /v3/channels/sms/{country}/compliance, as a read only call to a real account returned them, cut down to the sender type each
// example uses (US TEN_DLC, GB ALPHANUMERIC). The catalog describes a market and holds nothing of the account. The offline mock serves these, and the
// library validates against the US entry when no live catalog is at hand.

export const US_CATALOG_DATA = {
  "channel": "sms",
  "country": "US",
  "number_types": [
    {
      "type": "TEN_DLC",
      "capabilities": [
        "SMS",
        "MMS",
        "Voice"
      ],
      "two_way": true,
      "destination_countries": [],
      "sender_id_regex": null,
      "fees": [],
      "terms": [],
      "eta": null,
      "compliance": {
        "brand": {
          "type": "OBJECT",
          "required": false,
          "regex": null,
          "options": [],
          "fields": {
            "legal_name": {
              "type": "TEXT",
              "required": true,
              "regex": null,
              "max_length": 100,
              "options": []
            },
            "business_name": {
              "type": "TEXT",
              "required": true,
              "regex": null,
              "min_length": 3,
              "max_length": 100,
              "options": []
            },
            "tax_id": {
              "type": "TEXT",
              "required": true,
              "regex": "^[A-Za-z0-9\\-.\\s]+$",
              "min_length": 2,
              "max_length": 50,
              "options": []
            },
            "tax_id_type": {
              "type": "TEXT",
              "required": true,
              "regex": null,
              "options": []
            },
            "ein_issuing_country": {
              "type": "TEXT",
              "required": false,
              "regex": null,
              "options": []
            },
            "entity_type": {
              "type": "SELECT",
              "required": true,
              "regex": null,
              "options": [
                "PRIVATE_PROFIT",
                "PUBLIC_PROFIT",
                "NON_PROFIT",
                "SOLE_PROPRIETOR",
                "GOVERNMENT"
              ]
            },
            "street": {
              "type": "TEXT",
              "required": true,
              "regex": null,
              "max_length": 100,
              "options": []
            },
            "city": {
              "type": "TEXT",
              "required": true,
              "regex": null,
              "max_length": 100,
              "options": []
            },
            "state": {
              "type": "TEXT",
              "required": true,
              "regex": null,
              "max_length": 100,
              "options": []
            },
            "postal_code": {
              "type": "TEXT",
              "required": true,
              "regex": null,
              "max_length": 10,
              "options": []
            },
            "country": {
              "type": "TEXT",
              "required": true,
              "regex": null,
              "options": []
            },
            "website": {
              "type": "URL",
              "required": true,
              "regex": "^\\s*[Hh][Tt][Tt][Pp][Ss]?://[^\\s/?#]+([/?#]\\S*(\\s+\\S+)*)?\\s*$",
              "max_length": 100,
              "options": []
            },
            "contact_name": {
              "type": "TEXT",
              "required": true,
              "regex": null,
              "max_length": 100,
              "options": []
            },
            "contact_email": {
              "type": "EMAIL",
              "required": true,
              "regex": "^[^@\\s]+@[^@\\s]+\\.[^@\\s.]+$",
              "options": []
            },
            "contact_phone": {
              "type": "PHONE",
              "required": true,
              "regex": "^\\+[1-9]\\d{1,14}$",
              "options": []
            }
          }
        },
        "campaign": {
          "type": "OBJECT",
          "required": true,
          "regex": null,
          "options": [],
          "fields": {
            "description": {
              "type": "TEXT",
              "required": true,
              "regex": null,
              "min_length": 40,
              "options": []
            },
            "message_flow": {
              "type": "TEXT",
              "required": true,
              "regex": null,
              "min_length": 40,
              "max_length": 4096,
              "options": []
            },
            "use_cases": {
              "type": "LIST",
              "required": true,
              "regex": null,
              "options": [],
              "fields": {
                "use_case": {
                  "type": "SELECT",
                  "required": true,
                  "regex": null,
                  "options": [
                    "MARKETING",
                    "ACCOUNT_NOTIFICATION",
                    "CUSTOMER_CARE",
                    "FRAUD_ALERT",
                    "2FA",
                    "DELIVERY_NOTIFICATION",
                    "SECURITY_ALERT",
                    "M2M",
                    "HIGHER_EDUCATION",
                    "POLLING_VOTING",
                    "PUBLIC_SERVICE_ANNOUNCEMENT"
                  ]
                },
                "sample_messages": {
                  "type": "LIST",
                  "required": true,
                  "regex": null,
                  "min_length": 20,
                  "max_length": 1024,
                  "options": []
                }
              }
            },
            "opt_in_message": {
              "type": "TEXT",
              "required": true,
              "regex": null,
              "min_length": 20,
              "max_length": 1024,
              "options": []
            },
            "opt_out_message": {
              "type": "TEXT",
              "required": true,
              "regex": null,
              "min_length": 20,
              "max_length": 1024,
              "options": []
            },
            "help_message": {
              "type": "TEXT",
              "required": true,
              "regex": null,
              "min_length": 20,
              "max_length": 1024,
              "options": []
            },
            "opt_in_keywords": {
              "type": "TEXT",
              "required": true,
              "regex": null,
              "options": []
            },
            "opt_out_keywords": {
              "type": "TEXT",
              "required": true,
              "regex": null,
              "options": []
            },
            "help_keywords": {
              "type": "TEXT",
              "required": true,
              "regex": null,
              "options": []
            },
            "privacy_policy_link": {
              "type": "URL",
              "required": true,
              "regex": "^\\s*[Hh][Tt][Tt][Pp][Ss]?://[^\\s/?#]+([/?#]\\S*(\\s+\\S+)*)?\\s*$",
              "options": []
            },
            "terms_and_conditions_link": {
              "type": "URL",
              "required": true,
              "regex": "^\\s*[Hh][Tt][Tt][Pp][Ss]?://[^\\s/?#]+([/?#]\\S*(\\s+\\S+)*)?\\s*$",
              "options": []
            },
            "volume": {
              "type": "TEXT",
              "required": true,
              "regex": null,
              "options": []
            }
          }
        },
        "documents": []
      }
    }
  ]
} as const;

export const GB_CATALOG_DATA = {
  "channel": "sms",
  "country": "GB",
  "number_types": [
    {
      "type": "ALPHANUMERIC",
      "capabilities": [
        "SMS"
      ],
      "two_way": false,
      "destination_countries": [],
      "sender_id_regex": null,
      "fees": [],
      "terms": [],
      "eta": {
        "name": "ETA",
        "value": 10,
        "max_value": null,
        "unit": "DAYS"
      },
      "compliance": {
        "sender_id": {
          "type": "TEXT",
          "required": true,
          "regex": "^[A-Za-z0-9]{3,11}$",
          "regex_message": "Sender ID must be 3-11 letters or numbers, with no spaces or symbols.",
          "options": []
        },
        "company_name": {
          "type": "TEXT",
          "required": true,
          "regex": "^[A-Za-z0-9][A-Za-z0-9\\s&.,'\\-()/]{0,99}$",
          "regex_message": "Company name must be 1-100 characters and can only contain letters, numbers, spaces and standard punctuation (& . , ' - ( ) /).",
          "options": []
        },
        "company_origin_country": {
          "type": "SELECT",
          "required": true,
          "regex": null,
          "options": [
            "Afghanistan",
            "Aland Islands",
            "Albania",
            "Algeria",
            "American Samoa",
            "Andorra",
            "Angola",
            "Anguilla",
            "Antarctica",
            "Antigua And Barbuda",
            "Argentina",
            "Armenia",
            "Aruba",
            "Australia",
            "Austria",
            "Azerbaijan",
            "Bahrain",
            "Bangladesh",
            "Barbados",
            "Belarus",
            "Belgium",
            "Belize",
            "Benin",
            "Bermuda",
            "Bhutan",
            "Bolivia",
            "Bonaire, Sint Eustatius and Saba",
            "Bosnia and Herzegovina",
            "Botswana",
            "Bouvet Island",
            "Brazil",
            "British Indian Ocean Territory",
            "Brunei",
            "Bulgaria",
            "Burkina Faso",
            "Burundi",
            "Cambodia",
            "Cameroon",
            "Canada",
            "Cape Verde",
            "Cayman Islands",
            "Central African Republic",
            "Chad",
            "Chile",
            "China",
            "Christmas Island",
            "Cocos (Keeling) Islands",
            "Colombia",
            "Comoros",
            "Congo",
            "Cook Islands",
            "Costa Rica",
            "Cote D'Ivoire (Ivory Coast)",
            "Croatia",
            "Cuba",
            "Curaçao",
            "Cyprus",
            "Czech Republic",
            "Democratic Republic of the Congo",
            "Denmark",
            "Djibouti",
            "Dominica",
            "Dominican Republic",
            "East Timor",
            "Ecuador",
            "Egypt",
            "El Salvador",
            "Equatorial Guinea",
            "Eritrea",
            "Estonia",
            "Ethiopia",
            "Falkland Islands",
            "Faroe Islands",
            "Fiji Islands",
            "Finland",
            "France",
            "French Guiana",
            "French Polynesia",
            "French Southern Territories",
            "Gabon",
            "Gambia The",
            "Georgia",
            "Germany",
            "Ghana",
            "Gibraltar",
            "Greece",
            "Greenland",
            "Grenada",
            "Guadeloupe",
            "Guam",
            "Guatemala",
            "Guernsey and Alderney",
            "Guinea",
            "Guinea-Bissau",
            "Guyana",
            "Haiti",
            "Heard Island and McDonald Islands",
            "Honduras",
            "Hong Kong S.A.R.",
            "Hungary",
            "Iceland",
            "India",
            "Indonesia",
            "Iran",
            "Iraq",
            "Ireland",
            "Israel",
            "Italy",
            "Jamaica",
            "Japan",
            "Jersey",
            "Jordan",
            "Kazakhstan",
            "Kenya",
            "Kiribati",
            "Kosovo",
            "Kuwait",
            "Kyrgyzstan",
            "Laos",
            "Latvia",
            "Lebanon",
            "Lesotho",
            "Liberia",
            "Libya",
            "Liechtenstein",
            "Lithuania",
            "Luxembourg",
            "Macau S.A.R.",
            "Madagascar",
            "Malawi",
            "Malaysia",
            "Maldives",
            "Mali",
            "Malta",
            "Man (Isle of)",
            "Marshall Islands",
            "Martinique",
            "Mauritania",
            "Mauritius",
            "Mayotte",
            "Mexico",
            "Micronesia",
            "Moldova",
            "Monaco",
            "Mongolia",
            "Montenegro",
            "Montserrat",
            "Morocco",
            "Mozambique",
            "Myanmar",
            "Namibia",
            "Nauru",
            "Nepal",
            "Netherlands",
            "New Caledonia",
            "New Zealand",
            "Nicaragua",
            "Niger",
            "Nigeria",
            "Niue",
            "Norfolk Island",
            "North Korea",
            "North Macedonia",
            "Northern Mariana Islands",
            "Norway",
            "Oman",
            "Pakistan",
            "Palau",
            "Palestine",
            "Panama",
            "Papua new Guinea",
            "Paraguay",
            "Peru",
            "Philippines",
            "Pitcairn Island",
            "Poland",
            "Portugal",
            "Puerto Rico",
            "Qatar",
            "Reunion",
            "Romania",
            "Russia",
            "Rwanda",
            "Saint Helena",
            "Saint Kitts And Nevis",
            "Saint Lucia",
            "Saint Pierre and Miquelon",
            "Saint Vincent And The Grenadines",
            "Saint-Barthelemy",
            "Saint-Martin (French part)",
            "Samoa",
            "San Marino",
            "Sao Tome and Principe",
            "Saudi Arabia",
            "Senegal",
            "Serbia",
            "Seychelles",
            "Sierra Leone",
            "Singapore",
            "Sint Maarten (Dutch part)",
            "Slovakia",
            "Slovenia",
            "Solomon Islands",
            "Somalia",
            "South Africa",
            "South Georgia",
            "South Korea",
            "South Sudan",
            "Spain",
            "Sri Lanka",
            "Sudan",
            "Suriname",
            "Svalbard And Jan Mayen Islands",
            "Swaziland",
            "Sweden",
            "Switzerland",
            "Syria",
            "Taiwan",
            "Tajikistan",
            "Tanzania",
            "Thailand",
            "The Bahamas",
            "Togo",
            "Tokelau",
            "Tonga",
            "Trinidad And Tobago",
            "Tunisia",
            "Turkey",
            "Turkmenistan",
            "Turks And Caicos Islands",
            "Tuvalu",
            "Uganda",
            "Ukraine",
            "United Arab Emirates",
            "United Kingdom",
            "United States",
            "United States Minor Outlying Islands",
            "Uruguay",
            "Uzbekistan",
            "Vanuatu",
            "Vatican City State (Holy See)",
            "Venezuela",
            "Vietnam",
            "Virgin Islands (British)",
            "Virgin Islands (US)",
            "Wallis And Futuna Islands",
            "Western Sahara",
            "Yemen",
            "Zambia",
            "Zimbabwe"
          ]
        },
        "website": {
          "type": "URL",
          "required": true,
          "regex": "^https?:\\/\\/([a-zA-Z0-9-]+\\.)+[a-zA-Z][a-zA-Z0-9-]{1,62}(:\\d{1,5})?(\\/[^\\s]*)?$",
          "regex_message": "Enter a valid website URL starting with http:// or https:// (e.g., https://www.example.com).",
          "options": []
        },
        "companys_scope_of_activity": {
          "type": "TEXTAREA",
          "required": true,
          "regex": "^(?=[\\s\\S]{10,500}$)\\S[\\s\\S]*\\S$",
          "regex_message": "Enter a description of 10-500 characters.",
          "options": []
        },
        "content": {
          "type": "TEXTAREA",
          "required": true,
          "regex": "^(?=[\\s\\S]{10,2000}$)\\S[\\s\\S]*\\S$",
          "regex_message": "Enter at least one sample message (10-2000 characters).",
          "options": []
        },
        "expected_monthly_volume": {
          "type": "NUMBER",
          "required": true,
          "regex": "^[1-9][0-9]{0,8}$",
          "regex_message": "Enter a whole number greater than 0, digits only (e.g., 50000).",
          "options": []
        },
        "documents": [
          {
            "key": "loa_uk",
            "name": "LOA_UK",
            "description": "A basic LOA is required for banking SIDs (chain LOA is supported). Both OTP and marketing traffic need preapproval. URL shorteners can not be whitelisted.\n\nIn case the sender ID/brand, belonging to a UK company, falls into at least one of the following categories, then a LOA document needs to be filled in:\nFinance, Banking and Fintech\nGovernment and Healthcare\nLogistics and Parcel Delivery\nMobile Network Operators/ Misc",
            "required": false,
            "accepted_formats": [
              "PDF",
              "DOCX",
              "JPG",
              "PNG"
            ],
            "has_template": true
          },
          {
            "key": "mef_registry_screenshot",
            "name": "MEF_Registry_Screenshot",
            "description": "For sender IDs protected by MEF (banking SIDs), upload a screenshot of the SID registration confirmation from the MEF Registry.",
            "required": false,
            "accepted_formats": [
              "PDF",
              "JPG",
              "PNG"
            ],
            "has_template": false
          }
        ]
      }
    }
  ]
} as const;
