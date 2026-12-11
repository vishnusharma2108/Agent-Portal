// Business rules are intentionally conservative. Unknown combinations stay MANUAL REVIEW.
function classify(observation) {
  const { orderFound, explicitDeletedMessage, fields, tractorDropdowns,
    paidBesideTractor, allTractorsOnHold, hasPopulatedField } = observation;

  if (!orderFound && explicitDeletedMessage) {
    return { detectedType: 'Deleted Load', confidence: 'HIGH', recommendedAction: 'NEED TO MARK DELETE', evidence: ['Explicit deleted in EBH message'] };
  }

  if (!orderFound || !fields?.length) {
    return { detectedType: 'MANUAL REVIEW', confidence: 'LOW', recommendedAction: 'MANUAL REVIEW', evidence: ['Order fields were not available for classification'] };
  }

  const enabledFields = fields.filter((field) => field.enabled);
  const disabledFields = fields.filter((field) => !field.enabled);
  const enabledTractors = tractorDropdowns.filter((field) => field.enabled);
  const disabledTractors = tractorDropdowns.filter((field) => !field.enabled);
  const nonTractorFields = fields.filter((field) => !field.isTractorDropdown);
  const enabledNonTractorFields = nonTractorFields.filter((field) => field.enabled);
  const disabledNonTractorFields = nonTractorFields.filter((field) => !field.enabled);
  const paidTractorDisabled = tractorDropdowns.some((field) =>
    observation.paidTractorNumbers?.includes(field.tractorNumber) && !field.enabled);

  if (disabledFields.length === 0 && hasPopulatedField) {
    return { detectedType: 'Book Load', confidence: 'HIGH', recommendedAction: 'MANUAL REVIEW', evidence: ['All observed fields enabled', 'At least one field contains data'] };
  }

  if (disabledTractors.length > 0 && disabledFields.length === disabledTractors.length &&
      enabledNonTractorFields.length === nonTractorFields.length && paidBesideTractor && paidTractorDisabled) {
    return {
      detectedType: 'PAYD / Pay Driver', confidence: 'HIGH', recommendedAction: 'REVIEW TRANSACTION RULES',
      evidence: ['At least one disabled Tractor dropdown shows Paid', 'All other relevant fields enabled'],
    };
  }

  if (tractorDropdowns.length > 0 && disabledTractors.length === tractorDropdowns.length &&
      (paidBesideTractor || allTractorsOnHold)) {
    return {
      detectedType: 'BCPD', confidence: 'HIGH', recommendedAction: 'MANUAL REVIEW',
      evidence: ['All Tractor dropdowns are disabled', allTractorsOnHold ? 'All Tractor dropdowns show On Hold' : 'Paid beside a Tractor dropdown'],
    };
  }

  if (enabledNonTractorFields.length === 0 && disabledNonTractorFields.length === nonTractorFields.length &&
      enabledTractors.length > 0 && disabledTractors.length === 0 && !paidBesideTractor) {
    return { detectedType: 'Bill Customer / BC', confidence: 'HIGH', recommendedAction: 'MANUAL REVIEW', evidence: ['Non-Tractor fields disabled', 'Tractor dropdown enabled', 'No Paid beside Tractor'] };
  }

  return {
    detectedType: 'MANUAL REVIEW', confidence: 'LOW', recommendedAction: 'MANUAL REVIEW',
    evidence: [`Enabled fields: ${enabledFields.length}`, `Disabled fields: ${disabledFields.length}`, `Tractor dropdowns: ${tractorDropdowns.length}`, `Paid beside Tractor: ${paidBesideTractor ? 'yes' : 'no'}`, `Populated field: ${hasPopulatedField ? 'yes' : 'no'}`],
  };
}

function recommendAction(observation) {
  if (observation.thirdTruckOnlyPaid && observation.allTrucksDisabled) return 'NO ACTION';
  if (observation.payd && observation.oneTruckEnabled) return 'NO ACTION';
  if (observation.truckOnHold) return 'NO ACTION';
  if (observation.payd && observation.tractorTransEntry === false) return 'CHECK ADMIN FLAG';
  if (observation.truckType === 'V Truck' && observation.tractorTransEntry === null) return 'MANUAL REVIEW';
  if (observation.truckType === 'Agent' && observation.agentTransEntry === false) return 'MANUAL REVIEW';
  return null;
}

module.exports = { classify, recommendAction };
