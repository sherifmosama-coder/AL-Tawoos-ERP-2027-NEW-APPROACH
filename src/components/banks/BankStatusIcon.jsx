import React from 'react';
import {
  CircleDotDashed,
  Hourglass,
  CircleDashedCheck,
  CircleCheckBig,
  ArchiveX,
  FileXCorner,
} from 'lucide-react';
import { BANK_TX_STATUS_MAP } from '../../utils/bankEngine';

const ICON_BY_KEY = {
  CircleDotDashed,
  Hourglass,
  CircleDashedCheck,
  CircleCheckBig,
  ArchiveX,
  FileXCorner,
};

export default function BankStatusIcon({
  status = 'draft',
  iconKey = '',
  className = 'h-3.5 w-3.5',
}) {
  const meta = BANK_TX_STATUS_MAP[status] || BANK_TX_STATUS_MAP.draft || BANK_TX_STATUS_MAP.not_yet;
  const key = iconKey || meta?.iconKey || 'CircleDotDashed';
  const IconComp = ICON_BY_KEY[key] || CircleDotDashed;
  return <IconComp className={`${className} ${meta?.iconColorClass || ''}`.trim()} />;
}
