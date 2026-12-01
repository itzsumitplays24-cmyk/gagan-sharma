import React from 'react';
import { Search } from 'lucide-react';
import { CollectionId } from '../data/catalog';

export type NavTarget =
  | { type: 'home' }
  | { type: 'catalog'; filter?: 'all' | 'new' | 'sunglasses' | 'optical' | 'bestsellers'; collection?: CollectionId }
  | { type: 'journal' }
  | { type: 'info'; pageId: string }
  | { type: 'face-guide' };

interface HeaderProps {
  cartCount: number;
  wishlistCount: number;
  isScrolled: boolean;
  authenticatedPhone?: string | null;
  onNavigate: (target: NavTarget) => void;
  onOpenSearch: () => void;
  onOpenAccount: () => void;
  onOpenWishlist: () => void;
  onOpenCart: () => void;
  onOpenLogin?: () => void;
  onSelectProduct?: (productId: string) => void;
}

export const Header: React.FC<HeaderProps> = ({
  isScrolled,
  authenticatedPhone,
  onNavigate,
  onOpenSearch,
  onOpenLogin,
}) => {
  const handleLogoClick = () => {
    if (onOpenLogin) {
      onOpenLogin();
    } else {
      onNavigate({ type: 'home' });
    }
  };

  return (
    <header
      className={`sticky top-0 z-40 bg-[#111111] text-white transition-shadow duration-300 ${
        isScrolled ? 'shadow-md border-b border-white/10' : 'border-b border-white/10'
      }`}
    >
      {/* Main Header Row */}
      <div className="max-w-[1440px] mx-auto px-4 sm:px-8 lg:px-12 h-[56px] lg:h-[68px] grid grid-cols-3 items-center">
        {/* Left: Emblem Logo (Mobile) / Search (Desktop) */}
        <div className="flex items-center justify-start">
          <button
            type="button"
            onClick={handleLogoClick}
            aria-label="Log in with phone number"
            className="lg:hidden min-h-[44px] min-w-[44px] -ml-2 flex items-center justify-center text-white/90 hover:opacity-85 transition-opacity"
          >
            <img
              src="/assets/aistudio/Bold_Geometric_Eye_Emblem_592a0176.webp"
              alt="EYEFY emblem"
              className="w-7 h-7 object-contain invert contrast-200 mix-blend-screen pointer-events-none"
            />
          </button>

          <button
            type="button"
            onClick={onOpenSearch}
            className="hidden lg:inline-flex items-center gap-2.5 text-[11px] tracking-[0.18em] uppercase text-white/90 hover:text-[#D6C2A0] transition-colors whitespace-nowrap shrink-0 py-2 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#B69A68]"
          >
            <Search className="w-4 h-4" strokeWidth={1.4} />
            <span>SEARCH</span>
          </button>
        </div>

        {/* Center: Brand Logo (Opens Phone OTP Login) */}
        <div className="flex flex-col items-center justify-center">
          <button
            type="button"
            onClick={handleLogoClick}
            aria-label={authenticatedPhone ? `Signed in as ${authenticatedPhone}` : 'Log in with phone number'}
            className="group inline-flex flex-col items-center justify-center whitespace-nowrap shrink-0 py-1 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#B69A68]"
          >
            <span className="inline-flex items-center gap-3 sm:gap-4">
              <span
                aria-hidden="true"
                className="w-4 sm:w-6 h-[1px] bg-[#B69A68]/70 group-hover:w-7 group-hover:bg-[#D6C2A0] transition-all duration-300"
              />
              <span className="font-serif text-[23px] sm:text-[28px] lg:text-[31px] tracking-[0.42em] pl-[0.42em] uppercase font-normal text-[#F7F1E9] group-hover:text-[#D6C2A0] transition-colors duration-300">
                EYEFY
              </span>
              <span
                aria-hidden="true"
                className="w-4 sm:w-6 h-[1px] bg-[#B69A68]/70 group-hover:w-7 group-hover:bg-[#D6C2A0] transition-all duration-300"
              />
            </span>
          </button>
        </div>

        {/* Right: Signed-In Status Indicator when authenticated */}
        <div className="flex items-center justify-end">
          {authenticatedPhone && (
            <button
              type="button"
              onClick={handleLogoClick}
              className="text-[10px] tracking-[0.16em] uppercase text-[#D6C2A0] hover:text-white transition-colors tabular-nums"
            >
              {authenticatedPhone}
            </button>
          )}
        </div>
      </div>
    </header>
  );
};
