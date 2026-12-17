#!/usr/bin/env python3
"""Validate the canonical JSON and compile it into a searchable SQLite database."""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import sqlite3
import sys
from datetime import date
from pathlib import Path
from typing import Any


BASE_DIR = Path(__file__).resolve().parent
DEFAULT_SOURCE = BASE_DIR / "villicus-crop-knowledge.json"
DEFAULT_OUTPUT = BASE_DIR / "villicus-crop-knowledge.sqlite"
SHA256_RE = re.compile(r"^[0-9a-f]{64}$")

def compact_json(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def expand_local_sources(data: dict[str, Any]) -> list[dict[str, Any]]:
    columns = data["local_source_columns"]
    result = []
    for row in data["local_sources"]:
        if len(row) != len(columns):
            raise ValueError(f"Local source row has {len(row)} values; expected {len(columns)}")
        result.append(dict(zip(columns, row)))
    return result


def all_sources(data: dict[str, Any]) -> list[dict[str, Any]]:
    local = expand_local_sources(data)
    external = [
        {
            "source_id": source["id"],
            "source_kind": source.get("type", "external"),
            "status": source.get("status", "active_reference"),
            "file_name": None,
            "sha256": None,
            "url": source.get("url"),
            **source,
        }
        for source in data["external_sources"]
    ]
    return [
        {
            "source_id": source["source_id"],
            "source_group": "local" if source in local else "external",
            "source_kind": source.get("kind", source.get("type", "unknown")),
            "status": source.get("status"),
            "file_name": source.get("file_name"),
            "sha256": source.get("sha256"),
            "url": source.get("url"),
            "record_json": compact_json(source),
        }
        for source in local + external
    ]


def validate(data: dict[str, Any]) -> list[str]:
    errors: list[str] = []
    for key in ("schema_version", "dataset", "ontology", "regions", "crops", "entries",
                "practice_cards", "local_source_columns", "local_sources", "external_sources",
                "source_documents", "source_claims", "production_domains", "farm_intelligence_guides",
                "decision_playbooks", "economic_thresholds", "plan_lessons", "price_key_catalog",
                "market_price_contract", "retrieval_contract", "economic_threshold_model", "field_guides",
                "soil_taxonomy", "field_moments", "farmer_stories", "livestock_lifecycle_templates"):
        if key not in data:
            errors.append(f"Missing top-level key: {key}")
    if errors:
        return errors

    def unique_ids(items: list[dict[str, Any]], key: str, label: str) -> set[str]:
        seen: set[str] = set()
        for item in items:
            value = item.get(key)
            if not value:
                errors.append(f"{label} has an empty {key}")
            elif value in seen:
                errors.append(f"Duplicate {label} ID: {value}")
            seen.add(value)
        return seen

    region_ids = unique_ids(data["regions"], "id", "region")
    crop_ids = unique_ids(data["crops"], "id", "crop")
    entry_ids = unique_ids(data["entries"], "id", "entry")
    card_ids = unique_ids(data["practice_cards"], "id", "practice card")
    domain_ids = unique_ids(data["production_domains"], "id", "production domain")
    guide_ids = unique_ids(data["farm_intelligence_guides"], "id", "farm intelligence guide")
    playbook_ids = unique_ids(data["decision_playbooks"], "id", "decision playbook")
    threshold_ids = unique_ids(data["economic_thresholds"], "id", "economic threshold")
    lesson_ids = unique_ids(data["plan_lessons"], "id", "plan lesson")
    price_key_ids = unique_ids(data["price_key_catalog"], "id", "market price key")
    field_guide_ids = unique_ids(data["field_guides"], "id", "farmer field guide")
    moment_ids = unique_ids(data["field_moments"], "id", "field moment")
    story_ids = unique_ids(data["farmer_stories"], "id", "farmer story")
    livestock_template_ids = unique_ids(data["livestock_lifecycle_templates"], "id", "livestock lifecycle template")

    try:
        local = expand_local_sources(data)
    except (KeyError, ValueError) as exc:
        return errors + [str(exc)]

    local_ids = unique_ids(local, "source_id", "local source")
    external_ids = unique_ids(data["external_sources"], "id", "external source")
    if local_ids & external_ids:
        errors.append("Local and external source IDs overlap: " + ", ".join(sorted(local_ids & external_ids)))
    source_ids = local_ids | external_ids
    document_ids = unique_ids(data["source_documents"], "source_id", "source document")
    claim_ids = unique_ids(data["source_claims"], "id", "source claim")

    allowed_livestock_classes = {"calf", "dairy", "goat", "sheep", "poultry"}
    allowed_livestock_schedule_types = {"event", "rolling", "confirmed_pregnancy"}
    allowed_livestock_event_types = {"arrival", "birth"}
    for template in data["livestock_lifecycle_templates"]:
        template_id = template.get("id")
        schedule_type = template.get("schedule_type")
        if schedule_type not in allowed_livestock_schedule_types:
            errors.append(f"Livestock schedule {template_id} has invalid schedule type {schedule_type}")
        class_ids = template.get("class_ids", [])
        if not class_ids or any(class_id not in allowed_livestock_classes for class_id in class_ids):
            errors.append(f"Livestock schedule {template_id} has an unknown or missing livestock class")
        for domain_id in [*template.get("domain_ids", []), *template.get("related_domain_ids", [])]:
            if domain_id not in domain_ids:
                errors.append(f"Livestock schedule {template_id} references missing production domain {domain_id}")
        anchor_event = template.get("anchor_event_type")
        if schedule_type == "event" and anchor_event not in allowed_livestock_event_types:
            errors.append(f"Livestock schedule {template_id} has invalid event anchor {anchor_event}")
        if template.get("anchor_animal_role") and (anchor_event != "birth" or template["anchor_animal_role"] not in {"mother", "offspring"}):
            errors.append(f"Livestock schedule {template_id} has an invalid animal anchor role")
        tasks = template.get("tasks", [])
        if not tasks:
            errors.append(f"Livestock schedule {template_id} has no tasks")
            continue
        task_ids = unique_ids(tasks, "id", f"livestock task in {template_id}")
        if len(task_ids) != len(tasks):
            errors.append(f"Livestock schedule {template_id} has duplicate task IDs")
        for task in tasks:
            for required in ("title", "action", "check", "avoid", "small_win"):
                if not str(task.get(required, "")).strip():
                    errors.append(f"Livestock task {template_id}/{task.get('id')} is missing {required}")
            timing_fields = {
                "event": ("offset_days",),
                "rolling": ("offset_days", "repeat_every_days", "repeat_count"),
                "confirmed_pregnancy": ("days_before_window_start",),
            }.get(schedule_type, ())
            for field in timing_fields:
                value = task.get(field)
                if not isinstance(value, int) or isinstance(value, bool):
                    errors.append(f"Livestock task {template_id}/{task.get('id')} needs integer {field}")
                elif field in {"repeat_every_days", "repeat_count"} and value < 1:
                    errors.append(f"Livestock task {template_id}/{task.get('id')} needs positive {field}")
            for source_id in task.get("source_ids", []):
                if source_id not in source_ids:
                    errors.append(f"Livestock task {template_id}/{task.get('id')} references missing source {source_id}")

    for document in data["source_documents"]:
        source_id = document.get("source_id")
        if source_id not in source_ids:
            errors.append(f"Source document references missing source {source_id}")
        if not isinstance(document.get("content_text"), str) or not document["content_text"].strip():
            errors.append(f"Source document {source_id} has no searchable content")
        for crop_id in document.get("related_crops", []):
            if crop_id not in crop_ids:
                errors.append(f"Source document {source_id} references missing crop {crop_id}")
        for domain_id in document.get("related_domains", []):
            if domain_id not in domain_ids:
                errors.append(f"Source document {source_id} references missing production domain {domain_id}")

    for claim in data["source_claims"]:
        if claim.get("source_id") not in source_ids:
            errors.append(f"Source claim {claim.get('id')} references missing source {claim.get('source_id')}")
        crop_id = claim.get("crop_id")
        if crop_id and crop_id not in crop_ids:
            errors.append(f"Source claim {claim.get('id')} references missing crop {crop_id}")

    for region in data["regions"]:
        parent = region.get("parent")
        if parent and parent not in region_ids:
            errors.append(f"Region {region.get('id')} references missing parent {parent}")

    for source in local:
        digest = source.get("sha256")
        if not isinstance(digest, str) or not SHA256_RE.fullmatch(digest):
            errors.append(f"Local source {source.get('source_id')} has invalid SHA-256")
        if not isinstance(source.get("duplicate_count"), int) or source["duplicate_count"] < 1:
            errors.append(f"Local source {source.get('source_id')} has invalid duplicate_count")

    local_by_id = {source.get("source_id"): source for source in local}
    seen_duplicate_names: set[str] = set()
    for duplicate_set in data.get("duplicate_file_sets", []):
        source_id = duplicate_set.get("source_id")
        source = local_by_id.get(source_id)
        if source is None:
            errors.append(f"Duplicate file set references missing local source {source_id}")
            continue
        files = duplicate_set.get("files", [])
        if duplicate_set.get("sha256") != source.get("sha256"):
            errors.append(f"Duplicate file set hash differs from source {source_id}")
        if len(files) != source.get("duplicate_count"):
            errors.append(f"Duplicate file set {source_id} does not match duplicate_count")
        if files and files[0] != source.get("file_name"):
            errors.append(f"Duplicate file set {source_id} does not start with its primary filename")
        for file_name in files:
            if file_name in seen_duplicate_names:
                errors.append(f"Duplicate filename appears in more than one file set: {file_name}")
            seen_duplicate_names.add(file_name)

    for crop in data["crops"]:
        for source_id in crop.get("sources", []):
            if source_id not in source_ids:
                errors.append(f"Crop {crop.get('id')} references missing source {source_id}")

    for entry in data["entries"]:
        if entry.get("region") not in region_ids:
            errors.append(f"Entry {entry.get('id')} references missing region {entry.get('region')}")
        crop_id = entry.get("crop")
        if crop_id and crop_id not in crop_ids:
            errors.append(f"Entry {entry.get('id')} references missing crop {crop_id}")
        for source_id in entry.get("sources", []):
            if source_id not in source_ids:
                errors.append(f"Entry {entry.get('id')} references missing source {source_id}")
        if entry.get("type") == "dated_advisory":
            for date_key in ("valid_from", "valid_until"):
                try:
                    date.fromisoformat(entry[date_key])
                except (KeyError, TypeError, ValueError):
                    errors.append(f"Dated entry {entry.get('id')} needs valid {date_key}")
            if entry.get("valid_from") and entry.get("valid_until") and entry["valid_from"] > entry["valid_until"]:
                errors.append(f"Dated entry {entry.get('id')} expires before it starts")

    for card in data["practice_cards"]:
        if card.get("region") not in region_ids:
            errors.append(f"Practice card {card.get('id')} references missing region")
        for source_id in card.get("sources", []):
            if source_id not in source_ids:
                errors.append(f"Practice card {card.get('id')} references missing source {source_id}")

    for guide in data["farm_intelligence_guides"]:
        scope_type = guide.get("scope_type")
        crop_id = guide.get("crop_id")
        domain_id = guide.get("domain_id")
        if guide.get("region") not in region_ids:
            errors.append(f"Farm intelligence guide {guide.get('id')} references missing region {guide.get('region')}")
        if scope_type == "crop":
            if not crop_id or crop_id not in crop_ids:
                errors.append(f"Farm intelligence guide {guide.get('id')} references missing crop {crop_id}")
            if domain_id:
                errors.append(f"Crop guide {guide.get('id')} must not reference a production domain")
        elif scope_type == "production_domain":
            if not domain_id or domain_id not in domain_ids:
                errors.append(f"Farm intelligence guide {guide.get('id')} references missing production domain {domain_id}")
            if crop_id:
                errors.append(f"Production-domain guide {guide.get('id')} must not reference a crop")
        else:
            errors.append(f"Farm intelligence guide {guide.get('id')} has invalid scope_type {scope_type}")
        if not guide.get("sources"):
            errors.append(f"Farm intelligence guide {guide.get('id')} needs at least one source")
        for source_id in guide.get("sources", []):
            if source_id not in source_ids:
                errors.append(f"Farm intelligence guide {guide.get('id')} references missing source {source_id}")
        for playbook_id in guide.get("decision_playbooks", []):
            if playbook_id not in playbook_ids:
                errors.append(f"Farm intelligence guide {guide.get('id')} references missing playbook {playbook_id}")
        for price_key_id in guide.get("market_price_keys", []):
            if price_key_id not in price_key_ids:
                errors.append(f"Farm intelligence guide {guide.get('id')} references missing market key {price_key_id}")

    for guide in data["field_guides"]:
        scope = guide.get("scope")
        crop_id = guide.get("crop_id")
        domain_id = guide.get("domain_id")
        if scope == "crop":
            if crop_id not in crop_ids or domain_id:
                errors.append(f"Farmer field guide {guide.get('id')} has invalid crop scope")
        elif scope == "production_domain":
            if domain_id not in domain_ids or crop_id:
                errors.append(f"Farmer field guide {guide.get('id')} has invalid production-domain scope")
        else:
            errors.append(f"Farmer field guide {guide.get('id')} has invalid scope {scope}")
        if scope == "crop":
            if guide.get("cycle_anchor") not in {"sowing", "nursery_sowing", "transplant", "planting", "orchard_season"}:
                errors.append(f"Farmer field guide {guide.get('id')} needs a valid cycle_anchor")
            if not isinstance(guide.get("cycle_day_offset"), (int, float)):
                errors.append(f"Farmer field guide {guide.get('id')} needs a numeric cycle_day_offset")
        if not guide.get("sources"):
            errors.append(f"Farmer field guide {guide.get('id')} needs at least one source")
        for source_id in guide.get("sources", []):
            if source_id not in source_ids:
                errors.append(f"Farmer field guide {guide.get('id')} references missing source {source_id}")
        stages = guide.get("stages", []) if scope == "crop" else guide.get("management_stages", [])
        stage_ids = [stage.get("id") for stage in stages]
        if len(stage_ids) != len(set(stage_ids)):
            errors.append(f"Farmer field guide {guide.get('id')} has duplicate stage IDs")
        for stage in stages:
            if not stage.get("id") or not stage.get("name"):
                errors.append(f"Farmer field guide {guide.get('id')} has an unnamed stage")
            if scope == "production_domain" and not isinstance(stage.get("actions"), list):
                errors.append(f"Enterprise field guide {guide.get('id')} stage {stage.get('id')} needs an actions list")
            for task in stage.get("tasks", []):
                if not task.get("title") or not isinstance(task.get("day"), (int, float)):
                    errors.append(f"Farmer field guide {guide.get('id')} has an incomplete stage task")

    # Every named crop needs a usable field-stage sequence. The oilseed-unspecified
    # catalogue row is intentionally excluded because a species must be selected
    # before any phenology or calendar can be soundly assigned.
    crop_field_guides = {
        guide.get("crop_id"): guide
        for guide in data["field_guides"]
        if guide.get("scope") == "crop"
    }
    for crop_id in sorted(crop_ids - {"oilseed-unspecified"}):
        guide = crop_field_guides.get(crop_id)
        if not guide:
            errors.append(f"Named crop {crop_id} needs a field-stage guide")
            continue
        stages = guide.get("stages", [])
        if len(stages) < 6:
            errors.append(f"Named crop {crop_id} needs at least six observable stages")
        start_days = [stage.get("start_day") for stage in stages]
        if any(not isinstance(day, (int, float)) for day in start_days):
            errors.append(f"Named crop {crop_id} needs a numeric planning anchor for every stage")
        elif start_days != sorted(start_days):
            errors.append(f"Named crop {crop_id} stages must follow chronological planning-anchor order")

    soil_taxonomy = data["soil_taxonomy"]
    soil_textures = unique_ids(soil_taxonomy.get("texture_classes", []), "id", "soil texture class")
    soil_salinity = unique_ids(soil_taxonomy.get("salinity_classes", []), "id", "soil salinity class")
    soil_sodicity = unique_ids(soil_taxonomy.get("sodicity_classes", []), "id", "soil sodicity class")
    if not soil_textures or not soil_salinity or not soil_sodicity:
        errors.append("Soil taxonomy must define texture, salinity and sodicity axes")
    if not {"unknown", "clay", "loam", "sandy_loam", "clay_loam"}.issubset(soil_textures):
        errors.append("Soil texture taxonomy is missing required compatibility classes")
    soil_texture_groups = {item.get("group") for item in soil_taxonomy.get("texture_classes", []) if item.get("group")}
    stage_ids_by_scope = {}
    for guide in data["field_guides"]:
        scope_key = (guide.get("scope"), guide.get("crop_id") or guide.get("domain_id"))
        stages = guide.get("stages", []) if guide.get("scope") == "crop" else guide.get("management_stages", [])
        stage_ids_by_scope[scope_key] = {stage.get("id") for stage in stages}
    domain_stages = {key[1]: value for key, value in stage_ids_by_scope.items() if key[0] == "production_domain"}

    def check_context_record(record: dict[str, Any], label: str) -> None:
        scope = record.get("scope", "crop")
        crop_id, domain_id = record.get("crop_id"), record.get("domain_id")
        unscoped_culture = (
            record.get("story_type") == "documented_cultural_record"
            and not crop_id and not domain_id
            and "*" in record.get("stage_ids", [])
            and bool(record.get("region_ids", []))
        )
        if not unscoped_culture:
            if scope == "crop":
                if crop_id not in crop_ids or domain_id:
                    errors.append(f"{label} {record.get('id')} has invalid crop scope")
            elif scope == "production_domain":
                if domain_id not in domain_ids or crop_id:
                    errors.append(f"{label} {record.get('id')} has invalid production-domain scope")
                related_domains = record.get("related_domain_ids", [])
                if any(value not in domain_ids for value in related_domains):
                    errors.append(f"{label} {record.get('id')} references an unknown related production domain")
            else:
                errors.append(f"{label} {record.get('id')} has invalid scope {scope}")
        scope_key = (scope, crop_id or domain_id)
        known_stages = set(stage_ids_by_scope.get(scope_key, set()))
        if scope == "production_domain":
            for related_domain_id in record.get("related_domain_ids", []):
                known_stages.update(domain_stages.get(related_domain_id, set()))
        for stage_id in record.get("stage_ids", []):
            if stage_id != "*" and known_stages and stage_id not in known_stages:
                errors.append(f"{label} {record.get('id')} references unknown crop stage {stage_id}")
        for region_id in record.get("region_ids", []):
            if region_id not in region_ids:
                errors.append(f"{label} {record.get('id')} references unknown region {region_id}")
        for source_id in record.get("source_ids", []):
            if source_id not in source_ids:
                errors.append(f"{label} {record.get('id')} references unknown source {source_id}")
        for price_key_id in record.get("price_keys", []):
            if price_key_id not in price_key_ids:
                errors.append(f"{label} {record.get('id')} references unknown Market Prices key {price_key_id}")
        texture_refs = record.get("soil_texture_ids", [])
        salinity_refs = record.get("salinity_class_ids", [])
        sodicity_refs = record.get("sodicity_class_ids", [])
        if any(x != "*" and x not in soil_textures and x not in soil_texture_groups for x in texture_refs):
            errors.append(f"{label} {record.get('id')} references an unknown soil texture")
        if any(x != "*" and x not in soil_salinity for x in salinity_refs):
            errors.append(f"{label} {record.get('id')} references an unknown salinity class")
        if any(x != "*" and x not in soil_sodicity for x in sodicity_refs):
            errors.append(f"{label} {record.get('id')} references an unknown sodicity class")
        story_id = record.get("story_id")
        if story_id and story_id not in story_ids:
            errors.append(f"{label} {record.get('id')} references missing farmer story {story_id}")
        effects = record.get("measured_effects", [])
        for effect in effects:
            if not record.get("source_ids") or not effect.get("unit") or not effect.get("context"):
                errors.append(f"{label} {record.get('id')} has a numeric effect without source, unit or context")
            if effect.get("not_a_forecast") is not True:
                errors.append(f"{label} {record.get('id')} numeric effects must declare transfer limits")

    for story in data["farmer_stories"]:
        check_context_record(story, "Farmer story")
        if not story.get("story_type") or not story.get("verification_status"):
            errors.append(f"Farmer story {story.get('id')} needs type and verification status")
        if story.get("story_type") == "illustrative_vignette" and story.get("verification_status") != "not_a_documentary_case":
            errors.append(f"Illustrative story {story.get('id')} must not be presented as a documentary case")
        for effect in story.get("measured_effects", []):
            if not story.get("source_ids") or not effect.get("unit") or not effect.get("comparison"):
                errors.append(f"Farmer story {story.get('id')} has a numeric effect without source, unit or comparison")
            if effect.get("not_a_forecast") is not True:
                errors.append(f"Farmer story {story.get('id')} numeric effect must declare transfer limits")

    for moment in data["field_moments"]:
        check_context_record(moment, "Field moment")
        for required in ("title", "trigger", "check", "do", "avoid", "why", "risk_if_missed", "reversibility", "economic_check", "decision_type", "evidence_grade", "status"):
            if not moment.get(required):
                errors.append(f"Field moment {moment.get('id')} is missing {required}")
        quality = moment.get("quality_screen", {})
        for key in ("reliable", "relevant", "cost_saving", "real_or_actual"):
            check = quality.get(key, {})
            if not check.get("status") or not check.get("note"):
                errors.append(f"Field moment {moment.get('id')} is missing its {key} quality check")

    for playbook in data["decision_playbooks"]:
        if playbook.get("region") not in region_ids:
            errors.append(f"Decision playbook {playbook.get('id')} references missing region {playbook.get('region')}")
        for crop_id in [*playbook.get("crop_ids", []), *playbook.get("example_crop_ids", []), *playbook.get("example_threshold_crops", [])]:
            if crop_id not in crop_ids:
                errors.append(f"Decision playbook {playbook.get('id')} references missing crop {crop_id}")
        for domain_id in playbook.get("domain_ids", []):
            if domain_id not in domain_ids:
                errors.append(f"Decision playbook {playbook.get('id')} references missing domain {domain_id}")
        for source_id in playbook.get("sources", []):
            if source_id not in source_ids:
                errors.append(f"Decision playbook {playbook.get('id')} references missing source {source_id}")
        for threshold_id in playbook.get("example_threshold_ids", []):
            if threshold_id not in threshold_ids:
                errors.append(f"Decision playbook {playbook.get('id')} references missing example threshold {threshold_id}")
        for price_key_id in playbook.get("market_price_keys", []):
            if price_key_id not in price_key_ids:
                errors.append(f"Decision playbook {playbook.get('id')} references missing market key {price_key_id}")

    for threshold in data["economic_thresholds"]:
        if threshold.get("crop_id") not in crop_ids:
            errors.append(f"Economic threshold {threshold.get('id')} references missing crop {threshold.get('crop_id')}")
        if threshold.get("region") not in region_ids:
            errors.append(f"Economic threshold {threshold.get('id')} references missing region {threshold.get('region')}")
        for source_id in threshold.get("sources", []):
            if source_id not in source_ids:
                errors.append(f"Economic threshold {threshold.get('id')} references missing source {source_id}")
        if not threshold.get("criteria") or not threshold.get("sampling_method") or not threshold.get("transferability"):
            errors.append(f"Economic threshold {threshold.get('id')} needs criteria, sampling method and transferability")
        for criterion in threshold.get("criteria", []):
            if not criterion.get("metric") or not criterion.get("unit"):
                errors.append(f"Economic threshold {threshold.get('id')} has a criterion without metric or unit")
            numeric_fields = [
                key for key in ("value", "minimum", "maximum", "value_percent", "minimum_percent", "maximum_percent")
                if key in criterion
            ]
            if not numeric_fields or any(
                not isinstance(criterion.get(key), (int, float)) or isinstance(criterion.get(key), bool)
                for key in numeric_fields
            ):
                errors.append(f"Economic threshold {threshold.get('id')} has a non-numeric or empty criterion")
            if isinstance(criterion.get("minimum"), (int, float)) and isinstance(criterion.get("maximum"), (int, float)) and criterion["minimum"] > criterion["maximum"]:
                errors.append(f"Economic threshold {threshold.get('id')} has minimum greater than maximum")
        for reference_id in threshold.get("competing_references", []):
            if reference_id not in threshold_ids:
                errors.append(f"Economic threshold {threshold.get('id')} references missing competing threshold {reference_id}")
        competing_source_id = (threshold.get("competing_reference") or {}).get("source_id")
        if competing_source_id and competing_source_id not in source_ids:
            errors.append(f"Economic threshold {threshold.get('id')} references missing competing source {competing_source_id}")
        if threshold.get("region") not in {"PK", "PK-PB", "PK-PB-SP", "PK-PB-SP-DGK"} and threshold.get("status") != "reference_only_local_validation_required":
            errors.append(f"Non-Pakistan threshold {threshold.get('id')} must require local validation")

    for lesson in data["plan_lessons"]:
        for source_id in lesson.get("source_ids", []):
            if source_id not in source_ids:
                errors.append(f"Plan lesson {lesson.get('id')} references missing source {source_id}")
        for claim_id in lesson.get("source_claim_ids", []):
            if claim_id not in claim_ids:
                errors.append(f"Plan lesson {lesson.get('id')} references missing source claim {claim_id}")
        for crop_id in lesson.get("crop_ids", []):
            if crop_id not in crop_ids:
                errors.append(f"Plan lesson {lesson.get('id')} references missing crop {crop_id}")

    for price_key in data["price_key_catalog"]:
        crop_id = price_key.get("crop_id")
        domain_id = price_key.get("domain_id")
        if crop_id and crop_id not in crop_ids:
            errors.append(f"Market price key {price_key.get('id')} references missing crop {crop_id}")
        if domain_id and domain_id not in domain_ids:
            errors.append(f"Market price key {price_key.get('id')} references missing domain {domain_id}")
        if crop_id and domain_id:
            errors.append(f"Market price key {price_key.get('id')} cannot reference both crop and domain")
    contract = data["market_price_contract"]
    if contract.get("implementation_status") not in {
        "data_contract_only_app_adapter_pending",
        "implemented_in_villicus_app_exact_item_mapping",
        "implemented_exact_item_mapping_with_market_profile_isolation",
    }:
        errors.append("Market price contract has an unsupported app integration status")
    if not data["retrieval_contract"].get("display_pipeline"):
        errors.append("Retrieval contract needs a display pipeline")
    threshold_model = data["economic_threshold_model"]
    if not threshold_model.get("objective_eil_equation") or not threshold_model.get("et_definition"):
        errors.append("Economic threshold model must define the EIL equation and operational ET")
    for source_id in [threshold_model.get("source_id")]:
        if source_id and source_id not in source_ids:
            errors.append(f"Economic threshold model references missing source {source_id}")
    if not threshold_model.get("minimum_local_validation") or not threshold_model.get("price_update_policy"):
        errors.append("Economic threshold model must state local validation and price update rules")

    if len(entry_ids) != len(data["entries"]) or len(card_ids) != len(data["practice_cards"]):
        errors.append("Duplicate entry/card IDs detected")
    return errors


def verify_source_folder(data: dict[str, Any], source_folder: Path) -> list[str]:
    """Hash the supplied local source corpus against its manifest."""
    expected_files: dict[str, str] = {}
    for source in expand_local_sources(data):
        expected_files[source["file_name"]] = source["sha256"]
    for duplicate_set in data.get("duplicate_file_sets", []):
        for file_name in duplicate_set["files"]:
            expected_files[file_name] = duplicate_set["sha256"]

    errors = []
    for file_name, expected_hash in sorted(expected_files.items()):
        path = source_folder / file_name
        if not path.is_file():
            errors.append(f"Source file is missing: {path}")
            continue
        actual_hash = hashlib.sha256(path.read_bytes()).hexdigest()
        if actual_hash != expected_hash:
            errors.append(f"SHA-256 mismatch for {file_name}: expected {expected_hash}, got {actual_hash}")
    return errors


def build_database(data: dict[str, Any], output_path: Path) -> dict[str, int]:
    if output_path.exists():
        output_path.unlink()
    output_path.parent.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(output_path)
    schema_sql = (BASE_DIR / "schema.sql").read_text(encoding="utf-8")
    connection.executescript(schema_sql)
    try:
        connection.execute("BEGIN")
        connection.executemany(
            "INSERT INTO metadata(key, value) VALUES (?, ?)",
            [
                ("schema_version", data["schema_version"]),
                ("dataset_id", data["dataset"]["id"]),
                ("dataset_version", data["dataset"]["version"]),
                ("published_at", data["dataset"]["published_at"]),
                ("canonical_source", DEFAULT_SOURCE.name),
            ],
        )
        connection.execute(
            "INSERT INTO dataset_document(document_id, document_json) VALUES (?, ?)",
            ("canonical", compact_json(data)),
        )

        for region in data["regions"]:
            connection.execute(
                "INSERT INTO regions VALUES (?, ?, ?, ?, ?, ?, ?)",
                (region["id"], region.get("parent"), region["name"], region.get("country"),
                 region["status"], int(region.get("operational_advice", False)), compact_json(region)),
            )
        for crop in data["crops"]:
            connection.execute(
                "INSERT INTO crops VALUES (?, ?, ?, ?, ?, ?)",
                (crop["id"], crop["name"], crop.get("scientific"), crop["type"],
                 crop["coverage"], compact_json(crop)),
            )

        sources = all_sources(data)
        source_status_by_id = {source["source_id"]: source["status"] or "unknown" for source in sources}
        for source in sources:
            connection.execute(
                "INSERT INTO sources VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                (source["source_id"], source["source_group"], source["source_kind"], source["status"],
                 source["file_name"], source["sha256"], source["url"], source["record_json"]),
            )
        for crop in data["crops"]:
            connection.executemany(
                "INSERT INTO crop_sources(crop_id, source_id) VALUES (?, ?)",
                [(crop["id"], source_id) for source_id in crop.get("sources", [])],
            )

        for domain in data["production_domains"]:
            connection.execute(
                "INSERT INTO production_domains VALUES (?, ?, ?, ?, ?)",
                (domain["id"], domain["name"], domain["kind"], domain["coverage"], compact_json(domain)),
            )

        soil_taxonomy = data["soil_taxonomy"]
        for item in soil_taxonomy.get("texture_classes", []):
            connection.execute(
                "INSERT INTO soil_texture_classes VALUES (?, ?, ?, ?)",
                (item["id"], item["label"], item.get("group", "unknown"), compact_json(item)),
            )
        for item in soil_taxonomy.get("salinity_classes", []):
            connection.execute(
                "INSERT INTO soil_salinity_classes VALUES (?, ?, ?, ?)",
                (item["id"], item["label"], item.get("kind", "unknown"), compact_json(item)),
            )
        for item in soil_taxonomy.get("sodicity_classes", []):
            connection.execute(
                "INSERT INTO soil_sodicity_classes VALUES (?, ?, ?)",
                (item["id"], item["label"], compact_json(item)),
            )

        for template in data["livestock_lifecycle_templates"]:
            connection.execute(
                "INSERT INTO livestock_lifecycle_templates VALUES (?, ?, ?, ?, ?)",
                (template["id"], template["schedule_type"], template.get("anchor_event_type"),
                 template.get("status", "reference_only"), compact_json(template)),
            )
            connection.executemany(
                "INSERT INTO livestock_lifecycle_template_classes(template_id, class_id) VALUES (?, ?)",
                [(template["id"], class_id) for class_id in template.get("class_ids", [])],
            )
            connection.executemany(
                "INSERT INTO livestock_lifecycle_template_domains(template_id, domain_id, link_kind) VALUES (?, ?, ?)",
                [(template["id"], domain_id, "primary") for domain_id in template.get("domain_ids", [])]
                + [(template["id"], domain_id, "related") for domain_id in template.get("related_domain_ids", [])],
            )
            connection.execute(
                "INSERT INTO knowledge_search(record_id, record_type, status, source_id, title, body) VALUES (?, ?, ?, ?, ?, ?)",
                (f"livestock-template:{template['id']}", "livestock_lifecycle_template",
                 template.get("status", "reference_only"), "", template["id"], compact_json(template)),
            )
            for task in template.get("tasks", []):
                connection.execute(
                    "INSERT INTO livestock_lifecycle_template_tasks VALUES (?, ?, ?, ?)",
                    (template["id"], task["id"], task["title"], compact_json(task)),
                )
                connection.executemany(
                    "INSERT INTO livestock_lifecycle_task_sources(template_id, task_id, source_id) VALUES (?, ?, ?)",
                    [(template["id"], task["id"], source_id) for source_id in task.get("source_ids", [])],
                )
                search_record = {
                    "template_id": template["id"],
                    "class_ids": template.get("class_ids", []),
                    "domain_ids": template.get("domain_ids", []),
                    "related_domain_ids": template.get("related_domain_ids", []),
                    "schedule_type": template["schedule_type"],
                    "anchor_event_type": template.get("anchor_event_type"),
                    "transferability_note": template.get("transferability_note", ""),
                    "task": task,
                }
                connection.execute(
                    "INSERT INTO knowledge_search(record_id, record_type, status, source_id, title, body) VALUES (?, ?, ?, ?, ?, ?)",
                    (f"livestock-task:{template['id']}:{task['id']}", "livestock_lifecycle_task",
                     template.get("status", "reference_only"), (task.get("source_ids") or [""])[0],
                     task["title"], compact_json(search_record)),
                )

        for guide in data["farm_intelligence_guides"]:
            connection.execute(
                "INSERT INTO farm_intelligence_guides VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                (guide["id"], guide["scope_type"], guide.get("crop_id"), guide.get("domain_id"),
                 guide["region"], guide["status"], guide["evidence"], compact_json(guide)),
            )
            connection.executemany(
                "INSERT INTO guide_sources(guide_id, source_id) VALUES (?, ?)",
                [(guide["id"], source_id) for source_id in guide.get("sources", [])],
            )
            title = guide.get("title") or guide["id"]
            connection.execute(
                "INSERT INTO knowledge_search(record_id, record_type, status, source_id, title, body) VALUES (?, ?, ?, ?, ?, ?)",
                (guide["id"], "farm_intelligence_guide", guide["status"],
                 (guide.get("sources") or [""])[0], title, compact_json(guide)),
            )

        for guide in data["field_guides"]:
            connection.execute(
                "INSERT INTO farmer_field_guides VALUES (?, ?, ?, ?, ?, ?)",
                (guide["id"], guide["scope"], guide.get("crop_id"), guide.get("domain_id"),
                 guide["title"], compact_json(guide)),
            )
            connection.executemany(
                "INSERT INTO farmer_field_guide_sources(guide_id, source_id) VALUES (?, ?)",
                [(guide["id"], source_id) for source_id in guide.get("sources", [])],
            )
            connection.execute(
                "INSERT INTO knowledge_search(record_id, record_type, status, source_id, title, body) VALUES (?, ?, ?, ?, ?, ?)",
                (f"field-guide:{guide['id']}", "farmer_field_guide", "reference_only",
                 (guide.get("sources") or [""])[0], guide["title"], compact_json(guide)),
            )

        for story in data["farmer_stories"]:
            connection.execute(
                "INSERT INTO farmer_stories VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                (story["id"], story.get("crop_id"), story.get("domain_id"), story["story_type"],
                 story["verification_status"], story["evidence_grade"], story.get("status", "reference_only"), compact_json(story)),
            )
            connection.executemany(
                "INSERT INTO farmer_story_sources(story_id, source_id) VALUES (?, ?)",
                [(story["id"], source_id) for source_id in story.get("source_ids", [])],
            )
            connection.execute(
                "INSERT INTO knowledge_search(record_id, record_type, status, source_id, title, body) VALUES (?, ?, ?, ?, ?, ?)",
                (f"story:{story['id']}", "farmer_story", story.get("status", "reference_only"),
                 (story.get("source_ids") or [""])[0], story["title"], compact_json(story)),
            )

        for moment in data["field_moments"]:
            connection.execute(
                "INSERT INTO field_moments VALUES (?, ?, ?, ?, ?, ?, ?)",
                (moment["id"], moment.get("crop_id"), moment.get("domain_id"), moment["status"],
                 moment["priority"], moment["evidence_grade"], compact_json(moment)),
            )
            connection.executemany(
                "INSERT INTO field_moment_sources(moment_id, source_id) VALUES (?, ?)",
                [(moment["id"], source_id) for source_id in moment.get("source_ids", [])],
            )
            if moment.get("scope") == "production_domain":
                domain_ids = {moment.get("domain_id"), *moment.get("related_domain_ids", [])}
                connection.executemany(
                    "INSERT INTO field_moment_domains(moment_id, domain_id) VALUES (?, ?)",
                    [(moment["id"], domain_id) for domain_id in sorted(domain_ids) if domain_id],
                )
            connection.executemany(
                "INSERT INTO field_moment_regions(moment_id, region_id) VALUES (?, ?)",
                [(moment["id"], region_id) for region_id in moment.get("region_ids", [])],
            )
            connection.executemany(
                "INSERT INTO field_moment_stages(moment_id, stage_id) VALUES (?, ?)",
                [(moment["id"], stage_id) for stage_id in moment.get("stage_ids", [])],
            )
            connection.executemany(
                "INSERT INTO field_moment_soil_textures(moment_id, texture_selector) VALUES (?, ?)",
                [(moment["id"], texture_id) for texture_id in moment.get("soil_texture_ids", [])],
            )
            connection.executemany(
                "INSERT INTO field_moment_soil_salinity(moment_id, salinity_class_id) VALUES (?, ?)",
                [(moment["id"], class_id) for class_id in moment.get("salinity_class_ids", []) if class_id != "*"],
            )
            connection.executemany(
                "INSERT INTO field_moment_soil_sodicity(moment_id, sodicity_class_id) VALUES (?, ?)",
                [(moment["id"], class_id) for class_id in moment.get("sodicity_class_ids", []) if class_id != "*"],
            )
            connection.execute(
                "INSERT INTO knowledge_search(record_id, record_type, status, source_id, title, body) VALUES (?, ?, ?, ?, ?, ?)",
                (f"moment:{moment['id']}", "field_moment", moment["status"],
                 (moment.get("source_ids") or [""])[0], moment["title"], compact_json(moment)),
            )

        for document in data["source_documents"]:
            connection.execute(
                "INSERT INTO source_documents VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                (document["source_id"], document["title"], document["content_kind"],
                 source_status_by_id[document["source_id"]],
                 document.get("extraction_status", "summary_only"), document.get("page_count"),
                 document["content_text"], compact_json(document)),
            )
            connection.executemany(
                "INSERT INTO source_document_crops(source_id, crop_id) VALUES (?, ?)",
                [(document["source_id"], crop_id) for crop_id in document.get("related_crops", [])],
            )
            connection.executemany(
                "INSERT INTO source_document_domains(source_id, domain_id) VALUES (?, ?)",
                [(document["source_id"], domain_id) for domain_id in document.get("related_domains", [])],
            )
            connection.execute(
                "INSERT INTO knowledge_search(record_id, record_type, status, source_id, title, body) VALUES (?, ?, ?, ?, ?, ?)",
                (document["source_id"], "source_document", source_status_by_id[document["source_id"]],
                 document["source_id"], document["title"], document["content_text"]),
            )

        for claim in data["source_claims"]:
            connection.execute(
                "INSERT INTO source_claims VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (claim["id"], claim["source_id"], claim.get("crop_id"), claim["claim_type"],
                 claim.get("status", "captured_unverified"), claim.get("geography"), claim.get("period"),
                 claim["statement"], compact_json(claim)),
            )
            connection.execute(
                "INSERT INTO knowledge_search(record_id, record_type, status, source_id, title, body) VALUES (?, ?, ?, ?, ?, ?)",
                (claim["id"], "source_claim", claim.get("status", "captured_unverified"), claim["source_id"],
                 claim.get("title", claim["claim_type"]),
                 " ".join([claim["statement"], compact_json(claim)])),
            )

        for entry in data["entries"]:
            connection.execute(
                "INSERT INTO entries VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (entry["id"], entry["type"], entry["title"], entry["region"], entry.get("crop"),
                 entry.get("status", "reference_only"), entry.get("valid_from"), entry.get("valid_until"),
                 entry.get("evidence"), entry.get("measure"), entry.get("value"), entry.get("unit"),
                 compact_json(entry)),
            )
            connection.executemany(
                "INSERT INTO entry_sources(entry_id, source_id) VALUES (?, ?)",
                [(entry["id"], source_id) for source_id in entry.get("sources", [])],
            )
            connection.execute(
                "INSERT INTO knowledge_search(record_id, record_type, status, source_id, title, body) VALUES (?, ?, ?, ?, ?, ?)",
                (entry["id"], "entry", entry.get("status", "reference_only"), "", entry["title"], compact_json(entry)),
            )

        for card in data["practice_cards"]:
            connection.execute(
                "INSERT INTO practice_cards VALUES (?, ?, ?, ?, ?, ?, ?)",
                (card["id"], card["title"], card["region"], card.get("scope", "all_crops"), card["priority"],
                 card["evidence"], compact_json(card)),
            )
            connection.executemany(
                "INSERT INTO practice_sources(card_id, source_id) VALUES (?, ?)",
                [(card["id"], source_id) for source_id in card.get("sources", [])],
            )
            connection.execute(
                "INSERT INTO knowledge_search(record_id, record_type, status, source_id, title, body) VALUES (?, ?, ?, ?, ?, ?)",
                (card["id"], "practice_card", card.get("status", "active_reference"),
                 (card.get("sources") or [""])[0], card["title"], compact_json(card)),
            )

        for item in data["price_key_catalog"]:
            connection.execute(
                "INSERT INTO price_key_catalog VALUES (?, ?, ?, ?, ?, ?)",
                (item["id"], item["kind"], item.get("crop_id"), item.get("domain_id"),
                 item.get("app_item_id"), compact_json(item)),
            )

        for playbook in data["decision_playbooks"]:
            connection.execute(
                "INSERT INTO decision_playbooks VALUES (?, ?, ?, ?)",
                (playbook["id"], playbook["region"], playbook.get("status", "reference_only"), compact_json(playbook)),
            )
            connection.executemany(
                "INSERT INTO playbook_sources(playbook_id, source_id) VALUES (?, ?)",
                [(playbook["id"], source_id) for source_id in playbook.get("sources", [])],
            )
            connection.executemany(
                "INSERT INTO playbook_price_keys(playbook_id, price_key_id) VALUES (?, ?)",
                [(playbook["id"], key_id) for key_id in playbook.get("market_price_keys", [])],
            )
            connection.execute(
                "INSERT INTO knowledge_search(record_id, record_type, status, source_id, title, body) VALUES (?, ?, ?, ?, ?, ?)",
                (playbook["id"], "decision_playbook", playbook.get("status", "reference_only"),
                 (playbook.get("sources") or [""])[0], playbook["title"], compact_json(playbook)),
            )

        # These links reference both decision_playbooks and price_key_catalog;
        # insert them only after those parent records exist.
        for guide in data["farm_intelligence_guides"]:
            connection.executemany(
                "INSERT INTO guide_playbooks(guide_id, playbook_id) VALUES (?, ?)",
                [(guide["id"], playbook_id) for playbook_id in guide.get("decision_playbooks", [])],
            )
            connection.executemany(
                "INSERT INTO guide_price_keys(guide_id, price_key_id) VALUES (?, ?)",
                [(guide["id"], key_id) for key_id in guide.get("market_price_keys", [])],
            )

        for threshold in data["economic_thresholds"]:
            connection.execute(
                "INSERT INTO economic_thresholds VALUES (?, ?, ?, ?, ?, ?)",
                (threshold["id"], threshold["crop_id"], threshold["region"], threshold["pest_id"],
                 threshold["status"], compact_json(threshold)),
            )
            connection.executemany(
                "INSERT INTO threshold_sources(threshold_id, source_id) VALUES (?, ?)",
                [(threshold["id"], source_id) for source_id in threshold.get("sources", [])],
            )
            connection.execute(
                "INSERT INTO knowledge_search(record_id, record_type, status, source_id, title, body) VALUES (?, ?, ?, ?, ?, ?)",
                (threshold["id"], "economic_threshold", threshold["status"],
                 (threshold.get("sources") or [""])[0], threshold["title"], compact_json(threshold)),
            )

        for lesson in data["plan_lessons"]:
            connection.execute(
                "INSERT INTO plan_lessons VALUES (?, ?, ?)",
                (lesson["id"], lesson["status"], compact_json(lesson)),
            )
            connection.executemany(
                "INSERT INTO plan_lesson_sources(lesson_id, source_id) VALUES (?, ?)",
                [(lesson["id"], source_id) for source_id in lesson.get("source_ids", [])],
            )
            connection.execute(
                "INSERT INTO knowledge_search(record_id, record_type, status, source_id, title, body) VALUES (?, ?, ?, ?, ?, ?)",
                (lesson["id"], "plan_lesson", lesson["status"],
                 (lesson.get("source_ids") or [""])[0], lesson["title"], compact_json(lesson)),
            )

        for crop in data["crops"]:
            connection.execute(
                "INSERT INTO knowledge_search(record_id, record_type, status, source_id, title, body) VALUES (?, ?, ?, ?, ?, ?)",
                (crop["id"], "crop", crop["coverage"], (crop.get("sources") or [""])[0], crop["name"],
                 " ".join([crop.get("scientific") or "", " ".join(crop.get("aliases", [])), compact_json(crop)])),
            )
        for source in sources:
            title = source.get("title") or source.get("file_name") or source["source_id"]
            connection.execute(
                "INSERT INTO knowledge_search(record_id, record_type, status, source_id, title, body) VALUES (?, ?, ?, ?, ?, ?)",
                (source["source_id"], "source", source["status"] or "unknown", source["source_id"],
                 title, source["record_json"]),
            )

        connection.commit()
        connection.execute("PRAGMA optimize")
        return {
            "regions": len(data["regions"]),
            "crops": len(data["crops"]),
            "sources": len(sources),
            "entries": len(data["entries"]),
            "practice_cards": len(data["practice_cards"]),
            "source_documents": len(data["source_documents"]),
            "source_claims": len(data["source_claims"]),
            "production_domains": len(data["production_domains"]),
            "farm_intelligence_guides": len(data["farm_intelligence_guides"]),
            "farmer_field_guides": len(data["field_guides"]),
            "farmer_stories": len(data["farmer_stories"]),
            "field_moments": len(data["field_moments"]),
            "livestock_lifecycle_templates": len(data["livestock_lifecycle_templates"]),
            "livestock_lifecycle_tasks": sum(len(template.get("tasks", [])) for template in data["livestock_lifecycle_templates"]),
            "decision_playbooks": len(data["decision_playbooks"]),
            "economic_thresholds": len(data["economic_thresholds"]),
            "plan_lessons": len(data["plan_lessons"]),
            "price_key_catalog": len(data["price_key_catalog"]),
        }
    except Exception:
        connection.rollback()
        raise
    finally:
        connection.close()


def write_source_register(data: dict[str, Any], output_path: Path) -> None:
    """Write a compact human-readable inventory from the canonical source records."""
    local_sources = expand_local_sources(data)
    documents = {doc["source_id"]: doc for doc in data["source_documents"]}

    def cell(value: Any) -> str:
        return str(value if value is not None else "").replace("|", "\\|").replace("\n", " ")

    lines = [
        "# Villicus Source Register",
        "",
        f"Dataset version: {data['dataset']['version']}<br>",
        f"Local files: {sum(source.get('duplicate_count', 1) for source in local_sources)} supplied, "
        f"{len(local_sources)} unique source contents<br>",
        f"Web sources: {len(data['external_sources'])}; source documents: {len(data['source_documents'])}; "
        f"source claims: {len(data['source_claims'])}; farm-intelligence guides: {len(data['farm_intelligence_guides'])}; "
        f"livestock schedules: {len(data.get('livestock_lifecycle_templates', []))}; "
        f"livestock scheduled tasks: {sum(len(item.get('tasks', [])) for item in data.get('livestock_lifecycle_templates', []))}",
        "",
        "## User-supplied web pages",
        "",
        "| Source ID | Page | Last updated | Status | Scope | Funding/conflict disclosure |",
        "|---|---|---|---|---|---|",
    ]
    for source in data["external_sources"]:
        if source.get("type") != "secondary_agronomy_article":
            continue
        title = cell(source.get("title"))
        url = source.get("url", "")
        page = f"[{title}]({url})" if url else title
        lines.append("| " + " | ".join([
            cell(source.get("id")), page, cell(source.get("last_updated")),
            cell(source.get("status")), cell(source.get("geography")),
            cell(source.get("funding_or_conflict_statement", "Not stated in reviewed metadata; unknown.")),
        ]) + " |")

    lines.extend([
        "",
        "## Research, official extension and standards sources",
        "",
        "| Source ID | Source | Date | Evidence | Status | Scope and limitation | Funding/conflict disclosure |",
        "|---|---|---|---|---|---|---|",
    ])
    for source in data["external_sources"]:
        if source.get("type") == "secondary_agronomy_article":
            continue
        title = cell(source.get("title"))
        url = source.get("url", "")
        page = f"[{title}]({url})" if url else title
        lines.append("| " + " | ".join([
            cell(source.get("id")), page, cell(source.get("published")),
            cell(source.get("evidence")), cell(source.get("status")), cell(source.get("limit")),
            cell(source.get("funding_or_conflict_statement", "Not stated in reviewed metadata; unknown.")),
        ]) + " |")

    lines.extend([
        "",
        "## Local files",
        "",
        "| Source ID | Supplied path(s) | Type | Status | Extraction | Pages/slides | SHA-256 |",
        "|---|---|---|---|---|---:|---|",
    ])
    for source in sorted(local_sources, key=lambda row: (row.get("file_name") or "").casefold()):
        doc = documents.get(source["source_id"], {})
        paths = doc.get("source_paths") or [source.get("file_name", "")]
        lines.append("| " + " | ".join([
            cell(source.get("source_id")), cell("<br>".join(paths)), cell(source.get("kind")),
            cell(source.get("status")), cell(source.get("extraction_status")),
            cell(source.get("page_or_slide_count")), cell(source.get("sha256")),
        ]) + " |")
    lines.extend([
        "",
        "## Review notes",
        "",
        "- All 19 Zartash pages are secondary-source summaries. Their URLs, update dates, reported primary sources, and limits are stored in the canonical JSON.",
        "- Both internal 2026 plans remain in the source corpus. The impossible 31 April date is a review flag; it does not remove the source or its text.",
        "- A file named `Advisory/Production Plan Maize.pdf` is indexed as wheat because its first page says Wheat Production Plan. The root-level maize PDF is a separate hash and path.",
        "- `text_extracted` means meaningful text was found. `no_extractable_text_layer` and `manual_review_required` stay visible as extraction gaps; no missing text is fabricated.",
        "- `reviewed_reference` means a source summary was checked; it is not active advice. Every catalog crop and production domain has a reference-only Farm Intelligence guide with South Punjab priority, economics, soil context, risks and explicit localization gaps.",
        "- Historical price, margin, yield and ration figures are dated source claims only. The guides contain no live market prices, fertilizer/pesticide rates, feed formulas or veterinary doses.",
        "- Indian threshold values and lower-cost practices retain source geography and transfer limits; they are not South Punjab triggers without local validation.",
        "- Funding/conflict disclosure is recorded when stated. An undisclosed interest remains unknown; it is not treated as evidence of neutrality or misconduct.",
        "- Source-linked playbooks route guidance from current farm context. Market price keys are mapped to the app's current manual Price Book where exact item/unit matches; this package does not fetch or refresh the app price book.",
        "",
    ])
    output_path.write_text("\n".join(lines), encoding="utf-8")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=DEFAULT_SOURCE, help="Canonical JSON file")
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT, help="SQLite output file")
    parser.add_argument("--source-folder", type=Path, help="Optional folder containing the registered local source files")
    parser.add_argument("--validate-only", action="store_true", help="Validate JSON without writing SQLite")
    args = parser.parse_args()
    try:
        data = json.loads(args.source.read_text(encoding="utf-8"))
        errors = validate(data)
        if args.source_folder:
            errors.extend(verify_source_folder(data, args.source_folder.resolve()))
        if errors:
            print("Validation failed:", file=sys.stderr)
            for error in errors:
                print(f"- {error}", file=sys.stderr)
            return 1
        if args.validate_only:
            print(f"Valid {data['dataset']['id']} {data['dataset']['version']}")
            if args.source_folder:
                print(f"Verified local sources in {args.source_folder.resolve()}")
            return 0
        counts = build_database(data, args.output.resolve())
        register_path = BASE_DIR / "SOURCE_REGISTER.md"
        write_source_register(data, register_path)
        print(f"Built {args.output.resolve()}")
        print(f"Wrote {register_path}")
        print(" ".join(f"{key}={value}" for key, value in counts.items()))
        return 0
    except (OSError, json.JSONDecodeError, sqlite3.Error, ValueError) as exc:
        print(f"Build failed: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
